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

const isPt = (p: unknown) => Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === 'number' && Number.isFinite(n));
const isQuad = (q: unknown): q is Quad => Array.isArray(q) && q.length === 4 && q.every(isPt);
const quads = (v: unknown) => (Array.isArray(v) && v.length && v.length <= 40 && v.every(isQuad) ? (v as Quad[]) : undefined);

const isRect = (r: unknown): r is PanelRect => {
  const o = r as Partial<PanelRect> | null;
  return Boolean(o) && typeof o!.label === 'string' && [o!.x, o!.y, o!.width, o!.height].every((n) => typeof n === 'number' && Number.isFinite(n));
};
function segmentsOf(m: Partial<MockupMaster>): Pick<MockupMaster, 'layout' | 'size'> {
  const l = m.layout, z = m.size;
  const ok = Array.isArray(l) && l.length > 1 && l.length <= 40 && l.every(isRect) && Array.isArray(m.panels) && m.panels.length === l.length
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

const SCREEN_NAME = /^screen(?:\s+(p)?\s*(\d+))?$/i;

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
export async function readPsdMaster(file: File, panelCount: number): Promise<ReadMaster> {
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

  const main = smart.find((s) => !s.m![2]);
  const panelLayers = smart.filter((s) => s.m![1]).sort((a, b) => Number(a.m![2]) - Number(b.m![2]));
  const copyLayers = smart.filter((s) => !s.m![1] && s.m![2]).sort((a, b) => Number(a.m![2]) - Number(b.m![2]));

  let corners: Quad;
  let panels: Quad[] | undefined;
  let layout: PanelRect[] | undefined;
  let size: { width: number; height: number } | undefined;
  if (panelLayers.length > 1 && panelCount <= 1) {
    // A one-screen spec in segments (a band round a corner): the ad runs across
    // them, each taking a share as wide as its smart object.
    let x = 0;
    const h = Math.max(...panelLayers.map((s) => s.leaf.layer.placedLayer?.height ?? 0)) || 1;
    layout = panelLayers.map((s, i) => {
      const pl = s.leaf.layer.placedLayer!;
      const w = Math.max(1, Math.round(((pl.width ?? 1) * h) / (pl.height || h)));
      const r = { label: `S${i + 1}`, x, y: 0, width: w, height: h };
      x += w;
      return r;
    });
    size = { width: x, height: h };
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
): Promise<{ master: MockupMaster; summary: string }> {
  onStep?.('reading');
  const r = await readPsdMaster(file, panelCount > 1 ? panelCount : 0);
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
