/**
 * A screen's PSD master: the photo, where the screen is (exactly, from the
 * Photoshop file's smart objects) and whatever stands in front of it.
 *
 * The PSD is read in the browser. Its layers, by name:
 *   Screen            the screen: a smart object, distorted onto the screen
 *   Screen P1, P2, …  a screen of several panels: one smart object per panel
 *   Screen 2, 3, …    more screens showing the same ad (both sides of a pillar)
 *   everything under the screens   the photo
 *   everything over the screens    drawn over the ad: cut-outs, glare
 *   NOTE…             ignored
 *
 * Saved as content "master:<specId>" with the photo (JPEG) and the overlay
 * (PNG) in the file store. Anyone opening the studio on that screen gets it.
 */
import { api } from './api';
import type { LiveContentRecord } from './api';
import type { PanelRect, Quad } from './mockup';

export interface MockupMaster {
  /** File-store keys. */
  readonly photo: string;
  readonly overlay: string | null;
  readonly width: number;
  readonly height: number;
  readonly corners: Quad;
  readonly panels?: readonly Quad[];
  readonly copies?: readonly Quad[];
  /**
   * Segments of a screen whose spec is one screen (a band round a corner): each
   * panel's share of the ad, from its smart object's size. With `size`, the
   * whole ad's size. The panels' corners are in `panels`.
   */
  readonly layout?: readonly PanelRect[];
  readonly size?: { readonly width: number; readonly height: number };
  /** The PSD's file name, to show where it came from. */
  readonly file: string;
}

/* ---------- Saved masters ---------- */

let MASTERS = new Map<string, MockupMaster>();
const listeners = new Set<() => void>();

/** The most panels, segments or copies a master may have (Cresta's three drums are 42 strips). */
const MAX_PIECES = 120;
const isPt = (p: unknown) => Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === 'number' && Number.isFinite(n));
const isQuad = (q: unknown): q is Quad => Array.isArray(q) && q.length === 4 && q.every(isPt);
const quads = (v: unknown) => (Array.isArray(v) && v.length && v.length <= MAX_PIECES && v.every(isQuad) ? (v as Quad[]) : undefined);

const isRect = (r: unknown): r is PanelRect => {
  const o = r as Partial<PanelRect> | null;
  return Boolean(o) && typeof o!.label === 'string' && [o!.x, o!.y, o!.width, o!.height].every((n) => typeof n === 'number' && Number.isFinite(n));
};
function segmentsOf(m: Partial<MockupMaster>): Pick<MockupMaster, 'layout' | 'size'> {
  const l = m.layout, z = m.size;
  const ok = Array.isArray(l) && l.length > 1 && l.length <= MAX_PIECES && l.every(isRect) && Array.isArray(m.panels) && m.panels.length === l.length
    && z && typeof z.width === 'number' && typeof z.height === 'number' && z.width > 0 && z.height > 0;
  return ok ? { layout: l, size: { width: z.width, height: z.height } } : {};
}

function valid(d: unknown): MockupMaster | null {
  const m = d as Partial<MockupMaster> | null;
  if (!m || typeof m.photo !== 'string' || !isQuad(m.corners) || typeof m.width !== 'number' || typeof m.height !== 'number') return null;
  return {
    photo: m.photo,
    overlay: typeof m.overlay === 'string' ? m.overlay : null,
    width: m.width,
    height: m.height,
    corners: m.corners,
    panels: quads(m.panels),
    copies: quads(m.copies),
    ...segmentsOf(m),
    file: typeof m.file === 'string' ? m.file : 'master.psd',
  };
}

/** From the live content: every "master:*" record. Called by applyContent. */
export function applyMasterContent(list: readonly LiveContentRecord[]) {
  const next = new Map<string, MockupMaster>();
  for (const r of list) {
    if (!r.key.startsWith('master:')) continue;
    const m = valid(r.data);
    if (m) next.set(r.key.slice('master:'.length), m);
  }
  MASTERS = next;
  listeners.forEach((fn) => fn());
}

export function masterFor(specId: string | null | undefined): MockupMaster | null {
  return specId ? MASTERS.get(specId) ?? null : null;
}

/** After an admin saves or removes one, before the live data catches up. */
export function setMaster(specId: string, m: MockupMaster | null) {
  MASTERS = new Map(MASTERS);
  if (m) MASTERS.set(specId, m);
  else MASTERS.delete(specId);
  listeners.forEach((fn) => fn());
}

export function subscribeMasters(fn: () => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

/* ---------- Reading a PSD ---------- */

export interface ReadMaster {
  readonly photo: Blob;
  readonly overlay: Blob | null;
  readonly width: number;
  readonly height: number;
  readonly corners: Quad;
  readonly panels?: Quad[];
  readonly copies?: Quad[];
  readonly layout?: PanelRect[];
  readonly size?: { width: number; height: number };
  /** Things the admin should know: a warp that isn't followed, layers skipped. */
  readonly notes: string[];
}

/** The longest side the photo and overlay are kept at (as the studio's mock-ups). */
const MAX_SIDE = 2400;

type PsdLayer = import('ag-psd').Layer;
interface Leaf {
  readonly layer: PsdLayer;
  readonly opacity: number;
}

const BLEND: Record<string, GlobalCompositeOperation> = {
  normal: 'source-over',
  multiply: 'multiply',
  screen: 'screen',
  overlay: 'overlay',
  darken: 'darken',
  lighten: 'lighten',
  'color dodge': 'color-dodge',
  'color burn': 'color-burn',
  'hard light': 'hard-light',
  'soft light': 'soft-light',
  difference: 'difference',
  exclusion: 'exclusion',
  hue: 'hue',
  saturation: 'saturation',
  color: 'color',
  luminosity: 'luminosity',
  'linear dodge': 'lighter',
};

/** "Screen", "Screen 2" (another screen, same ad), "Screen P3" (panel or segment 3), "Screen 2 P3" (segment 3 of screen 2). */
const SCREEN_NAME = /^screen(?:\s+(\d+))?(?:\s+p\s*(\d+))?$/i;

/** The visible layers with pixels or a smart object, bottom to top. */
function leaves(layers: readonly PsdLayer[] | undefined, opacity = 1, out: Leaf[] = []): Leaf[] {
  for (const l of layers ?? []) {
    if (l.hidden) continue;
    const o = opacity * (l.opacity ?? 1);
    if (l.children) leaves(l.children, o, out);
    else out.push({ layer: l, opacity: o });
  }
  return out;
}

/** A layer's pixels with its layer mask applied (white shows, black hides). */
function masked(l: PsdLayer): CanvasImageSource | null {
  const src = l.canvas;
  if (!src) return null;
  const m = l.mask;
  if (!m?.canvas || m.disabled) return src;
  const w = src.width, h = src.height;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) return src;
  ctx.drawImage(src, 0, 0);
  const px = ctx.getImageData(0, 0, w, h);
  const mc = document.createElement('canvas');
  mc.width = w;
  mc.height = h;
  const mctx = mc.getContext('2d');
  if (!mctx) return src;
  // Outside the mask's own box, the mask is its default colour.
  const fill = m.defaultColor ?? 255;
  mctx.fillStyle = `rgb(${fill},${fill},${fill})`;
  mctx.fillRect(0, 0, w, h);
  mctx.drawImage(m.canvas, (m.left ?? 0) - (l.left ?? 0), (m.top ?? 0) - (l.top ?? 0));
  const mp = mctx.getImageData(0, 0, w, h).data;
  for (let i = 3; i < px.data.length; i += 4) px.data[i] = (px.data[i] * mp[i - 3]) / 255;
  ctx.putImageData(px, 0, 0);
  return c;
}

function flatten(list: readonly Leaf[], W: number, H: number, k: number, background: string | null): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(W * k));
  c.height = Math.max(1, Math.round(H * k));
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('no canvas');
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, c.width, c.height);
  }
  ctx.imageSmoothingQuality = 'high';
  for (const { layer, opacity } of list) {
    const img = masked(layer);
    if (!img || !layer.canvas) continue;
    ctx.save();
    ctx.globalAlpha = opacity;
    ctx.globalCompositeOperation = BLEND[layer.blendMode ?? 'normal'] ?? 'source-over';
    ctx.drawImage(img, (layer.left ?? 0) * k, (layer.top ?? 0) * k, layer.canvas.width * k, layer.canvas.height * k);
    ctx.restore();
  }
  return c;
}

const toBlob = (c: HTMLCanvasElement, type: string, q?: number) =>
  new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('The picture couldn’t be made.'))), type, q));

function hasPixels(c: HTMLCanvasElement): boolean {
  const s = document.createElement('canvas');
  s.width = Math.min(256, c.width);
  s.height = Math.min(256, c.height);
  const ctx = s.getContext('2d');
  if (!ctx) return true;
  ctx.drawImage(c, 0, 0, s.width, s.height);
  const d = ctx.getImageData(0, 0, s.width, s.height).data;
  for (let i = 3; i < d.length; i += 4) if (d[i] > 2) return true;
  return false;
}

/** True when Photoshop's warp actually bends the smart object (a flat grid isn't a warp). */
function isWarped(w: import('ag-psd').Warp | undefined): boolean {
  if (!w || !w.style || w.style === 'none') return false;
  if (w.style !== 'custom') return Math.abs(w.value ?? 0) > 0.001 || Math.abs(w.perspective ?? 0) > 0.001 || Math.abs(w.perspectiveOther ?? 0) > 0.001;
  const pts = w.customEnvelopeWarp?.meshPoints;
  const u = w.uOrder ?? 4, v = w.vOrder ?? 4;
  if (!pts || pts.length !== u * v) return false;
  const b = w.bounds;
  const left = b?.left?.value ?? 0, top = b?.top?.value ?? 0, right = b?.right?.value ?? 1, bottom = b?.bottom?.value ?? 1;
  const tol = Math.max(right - left, bottom - top) * 0.005;
  return pts.some((p, i) => {
    const gx = left + ((i % u) / (u - 1)) * (right - left), gy = top + (Math.floor(i / u) / (v - 1)) * (bottom - top);
    return Math.abs(p.x - gx) > tol || Math.abs(p.y - gy) > tol;
  });
}

/**
 * Reads a PSD master. `panelCount` is how many panels the screen's spec has
 * (0 for one screen), so a PSD made for another screen is caught.
 */
export async function readPsdMaster(file: File, panelCount: number, spec: { width: number; height: number } | null = null): Promise<ReadMaster> {
  const { readPsd } = await import('ag-psd');
  let psd: import('ag-psd').Psd;
  try {
    psd = readPsd(await file.arrayBuffer(), { skipCompositeImageData: true, skipThumbnail: true, skipLinkedFilesData: true });
  } catch {
    throw new Error('That file couldn’t be read as a Photoshop file. Save it from Photoshop as a .psd (with Maximize Compatibility on) and try again.');
  }
  const W = psd.width, H = psd.height;
  const all = leaves(psd.children);
  const notes: string[] = [];

  // The screens: smart objects named Screen, Screen P1…, Screen 2…
  const screens = all
    .map((leaf, at) => ({ leaf, at, m: SCREEN_NAME.exec((leaf.layer.name ?? '').trim()) }))
    .filter((s) => s.m);
  const notSmart = screens.filter((s) => !s.leaf.layer.placedLayer);
  if (notSmart.length) notes.push(`${notSmart.map((s) => `“${s.leaf.layer.name}”`).join(', ')} ${notSmart.length > 1 ? 'aren’t smart objects' : 'isn’t a smart object'}, so ${notSmart.length > 1 ? 'they were' : 'it was'} left out.`);
  const smart = screens.filter((s) => s.leaf.layer.placedLayer);
  if (!smart.length) {
    throw new Error('No screen found. In the PSD, the screen must be a smart object named “Screen” (or “Screen P1”, “Screen P2”… for a screen of several panels), distorted onto the screen in the photo.');
  }

  const quadOf = (l: PsdLayer): Quad => {
    const pl = l.placedLayer!;
    const t = pl.nonAffineTransform?.length === 8 ? pl.nonAffineTransform : pl.transform;
    return [0, 1, 2, 3].map((i) => [t[i * 2] / W, t[i * 2 + 1] / H]) as unknown as Quad;
  };
  for (const s of smart) {
    if (isWarped(s.leaf.layer.placedLayer?.warp)) notes.push(`“${s.leaf.layer.name}” is warped in Photoshop. The studio places the ad flat on its four corners; use the curve slider for a round screen.`);
  }

  const groupOf = (s: { m: RegExpExecArray | null }) => Number(s.m![1] ?? 1);
  const main = smart.find((s) => !s.m![1] && !s.m![2]);
  // Panels or segments, by screen then number: segments of several screens (three drums) each wrap the ad.
  const panelLayers = smart.filter((s) => s.m![2]).sort((a, b) => groupOf(a) - groupOf(b) || Number(a.m![2]) - Number(b.m![2]));
  const copyLayers = smart.filter((s) => s.m![1] && !s.m![2]).sort((a, b) => groupOf(a) - groupOf(b));

  let corners: Quad;
  let panels: Quad[] | undefined;
  let layout: PanelRect[] | undefined;
  let size: { width: number; height: number } | undefined;
  if (panelLayers.length > 1 && panelCount <= 1) {
    // A one-screen spec in segments (a band round a corner, strips round a
    // drum): the ad runs across them, each taking a share as wide as its
    // smart object.
    const h = spec?.height ?? (Math.max(...panelLayers.map((s) => s.leaf.layer.placedLayer?.height ?? 0)) || 1);
    const widths = panelLayers.map((s) => {
      const pl = s.leaf.layer.placedLayer!;
      return Math.max(1, Math.round(((pl.width ?? 1) * h) / (pl.height || h)));
    });
    // Each screen's segments, in order.
    const groups = new Map<number, number[]>();
    panelLayers.forEach((s, i) => groups.set(groupOf(s), [...(groups.get(groupOf(s)) ?? []), i]));
    const totals = [...groups.values()].map((g) => g.reduce((a, i) => a + widths[i], 0));
    // Wider than the ad (a drum seen half way round): the ad sits in the
    // middle and carries on round both sides, as it loops on the screen.
    const adW = spec && Math.max(...totals) > spec.width * 1.02 ? spec.width : Math.max(...totals);
    let crossed = false;
    layout = new Array<PanelRect>(widths.length);
    for (const [g, idx] of groups) {
      const total = idx.reduce((a, i) => a + widths[i], 0);
      let x = adW < total ? -(total - adW) / 2 : 0;
      for (const i of idx) {
        const w = widths[i];
        const at = ((Math.round(x) % adW) + adW) % adW;
        if (at + w > adW + 1) crossed = true;
        x += w;
        layout[i] = { label: groups.size > 1 ? `${g}·S${i + 1}` : `S${i + 1}`, x: Math.min(at, adW - w), y: 0, width: w, height: h };
      }
    }
    size = { width: adW, height: h };
    if (crossed) notes.push('A segment crosses the edge of the ad, so it shows the ad’s end squeezed. Make the segments meet at the ad’s edges.');
  }
  if (panelLayers.length) {
    if (!layout && panelLayers.length !== panelCount) {
      throw new Error(
        panelCount
          ? `This screen has ${panelCount} panels, but the PSD has ${panelLayers.length} (“Screen P…” layers). Check it’s the right screen’s master.`
          : `This screen is one screen, but the PSD has ${panelLayers.length} panels (“Screen P…” layers). Check it’s the right screen’s master.`,
      );
    }
    panels = panelLayers.map((s) => quadOf(s.leaf.layer));
    const xs = panels.flatMap((q) => q.map((p) => p[0])), ys = panels.flatMap((q) => q.map((p) => p[1]));
    const [l, t, r, b] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    corners = main ? quadOf(main.leaf.layer) : [[l, t], [r, t], [r, b], [l, b]];
  } else {
    // Panels that run together as one band (a curved food-court screen) can be one "Screen": the ad goes across all of them.
    if (panelCount > 1) notes.push(`The ${panelCount} panels are placed as one screen, the ad running across them. For each panel apart, name the layers “Screen P1” to “Screen P${panelCount}”.`);
    corners = quadOf((main ?? copyLayers[0]).leaf.layer);
  }
  const copies = (main || panelLayers.length ? copyLayers : copyLayers.slice(1)).map((s) => quadOf(s.leaf.layer));

  // Under the screens is the photo; over them, what stands in front.
  const first = Math.min(...smart.map((s) => s.at));
  const last = Math.max(...smart.map((s) => s.at));
  const isScreen = new Set(screens.map((s) => s.at));
  const under = all.filter((_, i) => i < first && !isScreen.has(i));
  const over = all.filter((l, i) => i > first && !isScreen.has(i) && !/^note\b/i.test((l.layer.name ?? '').trim()));
  if (!under.some((l) => l.layer.canvas)) throw new Error('There’s no photo under the screen. Put the photo in a layer below the Screen layers (the template calls it PHOTO).');
  if (all.some((l, i) => i > first && i < last && !isScreen.has(i))) notes.push('Some layers sit between the screens; they’re drawn over the ad.');

  const k = Math.min(1, MAX_SIDE / Math.max(W, H));
  const photoCanvas = flatten(under, W, H, k, '#000');
  const overCanvas = over.length ? flatten(over, W, H, k, null) : null;
  return {
    photo: await toBlob(photoCanvas, 'image/jpeg', 0.9),
    overlay: overCanvas && hasPixels(overCanvas) ? await toBlob(overCanvas, 'image/png') : null,
    width: photoCanvas.width,
    height: photoCanvas.height,
    corners,
    ...(panels ? { panels } : {}),
    ...(copies.length ? { copies } : {}),
    ...(layout && size ? { layout, size } : {}),
    notes,
  };
}

/* ---------- Saving one ---------- */

const dropFiles = (m: { photo: string; overlay: string | null }) =>
  Promise.allSettled([m.photo, m.overlay].filter((k): k is string => Boolean(k)).map((k) => api.deleteMaster(k)));

/**
 * Reads a PSD, uploads its photo and overlay and saves it as the screen's
 * master for everyone, replacing any master it had. Returns a one-line
 * summary for the admin. Nothing is left behind if it fails.
 */
export async function saveMasterFromPsd(
  specId: string,
  file: File,
  panelCount: number,
  onStep?: (step: 'reading' | 'saving') => void,
  /** The spec's size, for a master in segments that wrap round a drum. */
  spec: { width: number; height: number } | null = null,
): Promise<{ master: MockupMaster; summary: string }> {
  onStep?.('reading');
  const r = await readPsdMaster(file, panelCount > 1 ? panelCount : 0, spec);
  onStep?.('saving');
  const sent: { photo: string; overlay: string | null } = { photo: '', overlay: null };
  try {
    sent.photo = (await api.uploadMaster(specId, r.photo)).key;
    sent.overlay = r.overlay ? (await api.uploadMaster(specId, r.overlay)).key : null;
    const m: MockupMaster = {
      photo: sent.photo,
      overlay: sent.overlay,
      width: r.width,
      height: r.height,
      corners: r.corners,
      ...(r.panels ? { panels: r.panels } : {}),
      ...(r.copies ? { copies: r.copies } : {}),
      ...(r.layout && r.size ? { layout: r.layout, size: r.size } : {}),
      file: file.name,
    };
    await api.putContent(`master:${specId}`, m);
    const old = masterFor(specId);
    setMaster(specId, m);
    if (old) void dropFiles(old);
    const what = r.layout ? `${r.layout.length} segments` : r.panels ? `${r.panels.length} panels` : r.copies ? `${r.copies.length + 1} screens` : 'the screen';
    return { master: m, summary: `${what}${r.overlay ? ', with what stands in front of it' : ''}.${r.notes.length ? ` ${r.notes.join(' ')}` : ''}` };
  } catch (err) {
    if (sent.photo) void dropFiles(sent);
    throw err;
  }
}

/** Removes a screen's master for everyone. */
export async function removeMasterFor(specId: string) {
  const old = masterFor(specId);
  await api.deleteContent(`master:${specId}`);
  setMaster(specId, null);
  if (old) void dropFiles(old);
}

/* ---------- Fitting the ad to the opening ---------- */

const OPENINGS = new WeakMap<object, { corners: Quad; curve: number } | null>();

/**
 * When what stands in front of the screen (the overlay) leaves an opening
 * smaller than the screen's corners, the ad's edges would be hidden behind
 * it. This finds the opening (clear pixels round the screen's middle) and
 * returns corners, and a curve, that fit the ad inside it, so none of it is
 * cut off. Null when the overlay leaves the whole screen clear.
 */
export function openingFit(overlay: HTMLImageElement, corners: Quad): { corners: Quad; curve: number } | null {
  if (OPENINGS.has(overlay)) return OPENINGS.get(overlay)!;
  let out: { corners: Quad; curve: number } | null = null;
  try {
    out = findOpening(overlay, corners);
  } catch {
    out = null;
  }
  OPENINGS.set(overlay, out);
  return out;
}

function findOpening(overlay: HTMLImageElement, corners: Quad): { corners: Quad; curve: number } | null {
  const k = Math.min(1, 700 / Math.max(overlay.naturalWidth, overlay.naturalHeight));
  const w = Math.max(1, Math.round(overlay.naturalWidth * k)), h = Math.max(1, Math.round(overlay.naturalHeight * k));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(overlay, 0, 0, w, h);
  const a = ctx.getImageData(0, 0, w, h).data;
  const clear = (x: number, y: number) => a[(y * w + x) * 4 + 3] < 128;

  const q = corners.map(([x, y]) => [x * w, y * h]);
  const xs = q.map((p) => p[0]), ys = q.map((p) => p[1]);
  const qw = Math.max(...xs) - Math.min(...xs), qh = Math.max(...ys) - Math.min(...ys);
  // Look a little beyond the corners; an opening that runs off that box isn't a cut-out.
  const L = Math.max(0, Math.floor(Math.min(...xs) - qw * 0.15)), R = Math.min(w - 1, Math.ceil(Math.max(...xs) + qw * 0.15));
  const T = Math.max(0, Math.floor(Math.min(...ys) - qh * 0.15)), B = Math.min(h - 1, Math.ceil(Math.max(...ys) + qh * 0.15));
  const cx = Math.round(xs.reduce((s, v) => s + v, 0) / 4), cy = Math.round(ys.reduce((s, v) => s + v, 0) / 4);
  if (cx < L || cx > R || cy < T || cy > B || !clear(cx, cy)) return null;

  // The clear area round the middle.
  const seen = new Uint8Array(w * h);
  const stack = [cy * w + cx];
  seen[cy * w + cx] = 1;
  const px: number[] = [];
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % w, y = (i - x) / w;
    if (x <= L || x >= R || y <= T || y >= B) return null; // runs off: no cut-out here
    px.push(i);
    for (const j of [i - 1, i + 1, i - w, i + w]) {
      if (!seen[j]) {
        seen[j] = 1;
        const jx = j % w, jy = (j - jx) / w;
        if (clear(jx, jy)) stack.push(j);
      }
    }
  }
  if (px.length < qw * qh * 0.4) return null;

  // Its corners: the furthest points each way.
  let tl = px[0], tr = px[0], br = px[0], bl = px[0];
  const X = (i: number) => i % w, Y = (i: number) => (i - (i % w)) / w;
  for (const i of px) {
    const x = X(i), y = Y(i);
    if (x + y < X(tl) + Y(tl)) tl = i;
    if (x - y > X(tr) - Y(tr)) tr = i;
    if (x + y > X(br) + Y(br)) br = i;
    if (x - y < X(bl) - Y(bl)) bl = i;
  }
  const pts = [tl, tr, br, bl].map((i) => [X(i) + 0.5, Y(i) + 0.5]);

  // Only worth it when the opening is clearly inside the corners.
  const moved = pts.some((p, n) => Math.hypot(p[0] - q[n][0], p[1] - q[n][1]) > Math.max(qw, qh) * 0.015);
  if (!moved) return null;

  // A curved screen: how far the top and bottom edges dip (or rise) in the middle.
  const midX = Math.round((pts[0][0] + pts[1][0] + pts[2][0] + pts[3][0]) / 4);
  let top = Infinity, bottom = -Infinity;
  for (const i of px) {
    if (X(i) !== midX) continue;
    top = Math.min(top, Y(i));
    bottom = Math.max(bottom, Y(i));
  }
  const lineAt = (p0: number[], p1: number[]) => p0[1] + ((midX - p0[0]) / (p1[0] - p0[0] || 1)) * (p1[1] - p0[1]);
  const bowTop = top - lineAt(pts[0], pts[1]);
  const bowBottom = bottom + 1 - lineAt(pts[3], pts[2]);
  const height = (Math.hypot(pts[3][0] - pts[0][0], pts[3][1] - pts[0][1]) + Math.hypot(pts[2][0] - pts[1][0], pts[2][1] - pts[1][1])) / 2;
  // Both edges bow the same way on a curved screen; take the smaller, so the ad stays inside.
  const bow = Math.sign(bowTop) === Math.sign(bowBottom) ? Math.sign(bowTop) * Math.min(Math.abs(bowTop), Math.abs(bowBottom)) : 0;
  let curve = height > 0 ? bow / (height * 0.12) : 0;
  curve = Math.abs(curve) < 0.08 ? 0 : Math.max(-1, Math.min(1, curve));

  return { corners: pts.map(([x, y]) => [x / w, y / h]) as unknown as Quad, curve };
}
