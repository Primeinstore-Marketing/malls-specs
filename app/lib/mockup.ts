/**
 * The mock-up studio's data and drawing: where the screen is in each photo
 * (four corners), and putting a brand's artwork onto it in perspective.
 *
 * Corners an admin saves are site content "mockup:<id>" ({ src, corners, curve }),
 * shared with everyone, clients included. Anyone can drag the corners for
 * themselves; that's kept in this browser only.
 */
import type { LiveContentRecord } from './api';

/** A point as a share of the photo's width and height (0–1). */
export type Pt = readonly [number, number];
/** Top-left, top-right, bottom-right, bottom-left. */
export type Quad = readonly [Pt, Pt, Pt, Pt];

/* ---------- Which photo ---------- */

/** The photo's path, without the API host or query, so the same photo matches wherever it's shown. */
export function photoPath(src: string): string {
  try {
    const u = new URL(src, 'https://x.invalid');
    return decodeURIComponent(u.pathname);
  } catch {
    return src;
  }
}

/** A short, stable id for a photo, safe in a content key. */
export function photoId(src: string): string {
  let h = 2166136261;
  for (const ch of photoPath(src)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return (h >>> 0).toString(36);
}

/* ---------- Saved corners ---------- */

export interface SavedCorners {
  readonly src: string;
  readonly corners: Quad;
  /** For curved (cylinder) screens, −1 to 1; 0 or unset is flat. */
  readonly curve?: number;
  /** Screens of several panels: each panel's own corners, in the spec's panel order. */
  readonly panels?: readonly Quad[];
}

/** Where the screen is: its corners and how curved it is; for a screen of several panels, each panel's corners. */
export interface Placement {
  readonly corners: Quad;
  readonly curve: number;
  readonly panels?: readonly Quad[] | null;
}

const panelsOf = (v: unknown): readonly Quad[] | null => (Array.isArray(v) && v.length > 1 && v.length <= 40 && v.every(isQuad) ? (v as Quad[]) : null);

let SHARED = new Map<string, SavedCorners>();

/** From the live content: every "mockup:*" record. Called by applyContent. */
export function applyMockupContent(list: readonly LiveContentRecord[]) {
  SHARED = new Map(
    list
      .filter((r) => r.key.startsWith('mockup:'))
      .map((r) => [r.key.slice('mockup:'.length), r.data as SavedCorners] as const)
      .filter(([, d]) => isQuad(d?.corners)),
  );
}

const LOCAL_KEY = 'malls-specs:mockup:v1';

function readLocal(): Record<string, Placement | Quad> {
  try {
    return JSON.parse(localStorage.getItem(LOCAL_KEY) ?? '{}') as Record<string, Placement | Quad>;
  } catch {
    return {};
  }
}

const asPlacement = (v: Placement | Quad | undefined): Placement | null =>
  isQuad(v) ? { corners: v, curve: 0 } : v && isQuad(v.corners) ? { corners: v.corners, curve: Number(v.curve) || 0, panels: panelsOf(v.panels) } : null;

function isQuad(q: unknown): q is Quad {
  return Array.isArray(q) && q.length === 4 && q.every((p) => Array.isArray(p) && p.length === 2 && p.every((n) => typeof n === 'number' && Number.isFinite(n)));
}

/** Where to start: this browser's placement, else the shared one, else none. */
export function cornersFor(src: string): { placement: Placement | null; from: 'mine' | 'shared' | null } {
  const id = photoId(src);
  const mine = asPlacement(readLocal()[id]);
  if (mine) return { placement: mine, from: 'mine' };
  const shared = sharedCornersFor(src);
  return shared ? { placement: shared, from: 'shared' } : { placement: null, from: null };
}

export function sharedCornersFor(src: string): Placement | null {
  const s = SHARED.get(photoId(src));
  return s ? { corners: s.corners, curve: Number(s.curve) || 0, panels: panelsOf(s.panels) } : null;
}

export function keepMyCorners(src: string, p: Placement | null) {
  const all = readLocal();
  if (p) all[photoId(src)] = p;
  else delete all[photoId(src)];
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(all));
  } catch {
    /* Private mode: the corners last for this visit only. */
  }
}

/** After an admin saves: everyone's copy of this page has it straight away. */
export function setSharedCorners(src: string, p: Placement) {
  SHARED.set(photoId(src), { src: photoPath(src), corners: p.corners, curve: p.curve, ...(p.panels ? { panels: p.panels } : {}) });
}

/**
 * A first guess when nobody has marked the screen: a rectangle in the middle
 * of the photo with the screen's shape, to drag onto the real corners.
 */
export function guessQuad(photoW: number, photoH: number, screenRatio: number | null): Quad {
  const r = screenRatio && screenRatio > 0 ? screenRatio : 16 / 9;
  // Half the photo's width, or 60% of its height for tall screens.
  let w = photoW * 0.5;
  let h = w / r;
  if (h > photoH * 0.6) {
    h = photoH * 0.6;
    w = h * r;
  }
  const x0 = (photoW - w) / 2 / photoW;
  const y0 = (photoH - h) / 2 / photoH;
  const x1 = x0 + w / photoW;
  const y1 = y0 + h / photoH;
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
}

/* ---------- Drawing in perspective ---------- */

type XY = { x: number; y: number };

/** Maps the unit square onto a quad (p0 top-left … p3 bottom-left): Heckbert's square-to-quad. */
export function squareToQuad(p: readonly [XY, XY, XY, XY]): (u: number, v: number) => XY {
  const [a0, a1, a2, a3] = p;
  const dx1 = a1.x - a2.x, dx2 = a3.x - a2.x, dx3 = a0.x - a1.x + a2.x - a3.x;
  const dy1 = a1.y - a2.y, dy2 = a3.y - a2.y, dy3 = a0.y - a1.y + a2.y - a3.y;
  let g = 0, h = 0;
  const den = dx1 * dy2 - dx2 * dy1;
  if ((dx3 !== 0 || dy3 !== 0) && den !== 0) {
    g = (dx3 * dy2 - dx2 * dy3) / den;
    h = (dx1 * dy3 - dx3 * dy1) / den;
  }
  const a = a1.x - a0.x + g * a1.x, b = a3.x - a0.x + h * a3.x, c = a0.x;
  const d = a1.y - a0.y + g * a1.y, e = a3.y - a0.y + h * a3.y, f = a0.y;
  return (u, v) => {
    const w = g * u + h * v + 1;
    return { x: (a * u + b * v + c) / w, y: (d * u + e * v + f) / w };
  };
}

/**
 * The screen's surface: the square-to-quad map, bent for a curved screen.
 * A cylinder squeezes the picture towards its sides and bows its top and
 * bottom edges; `curve` (−1 to 1) sets how much, and which way they bow.
 */
export function screenMap(quad: readonly [XY, XY, XY, XY], curve = 0): (u: number, v: number) => XY {
  const map = squareToQuad(quad);
  if (!curve) return map;
  const theta = Math.abs(curve) * Math.PI * 0.75;
  const squeeze = (u: number) => 0.5 + (0.5 * Math.sin((u - 0.5) * theta)) / Math.sin(theta / 2);
  const height = (Math.hypot(quad[3].x - quad[0].x, quad[3].y - quad[0].y) + Math.hypot(quad[2].x - quad[1].x, quad[2].y - quad[1].y)) / 2;
  const bow = curve * height * 0.12;
  return (u, v) => {
    const p = map(squeeze(u), v);
    return { x: p.x, y: p.y + bow * 4 * u * (1 - u) };
  };
}

/** The outline of the screen's surface, for drawing and clipping. */
export function screenOutline(quad: readonly [XY, XY, XY, XY], curve = 0, steps = 24): XY[] {
  const m = screenMap(quad, curve);
  const out: XY[] = [];
  for (let i = 0; i <= steps; i++) out.push(m(i / steps, 0));
  for (let i = 0; i <= steps; i++) out.push(m(1, i / steps));
  for (let i = steps; i >= 0; i--) out.push(m(i / steps, 1));
  for (let i = steps; i >= 0; i--) out.push(m(0, i / steps));
  return out;
}

const AVERAGES = new WeakMap<object, string>();
/** The artwork's average colour (as a CSS colour), worked out once per image. */
function averageColour(art: Artwork): string {
  const key = art.image as object;
  const known = AVERAGES.get(key);
  if (known) return known;
  let colour = '#000';
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    const x = c.getContext('2d');
    if (x) {
      x.drawImage(art.image, 0, 0, 1, 1);
      const [r, g, b] = x.getImageData(0, 0, 1, 1).data;
      colour = `rgb(${r},${g},${b})`;
    }
  } catch {
    /* A tainted image can't be read: black. */
  }
  AVERAGES.set(key, colour);
  return colour;
}

/** Draws one triangle of the image (s0–s2, image pixels) onto d0–d2, clipped, a hair larger so neighbours meet without seams. */
function triangle(ctx: CanvasRenderingContext2D, img: CanvasImageSource, s: readonly [XY, XY, XY], d: readonly [XY, XY, XY]) {
  const cx = (d[0].x + d[1].x + d[2].x) / 3;
  const cy = (d[0].y + d[1].y + d[2].y) / 3;
  const grow = (p: XY) => {
    const vx = p.x - cx, vy = p.y - cy;
    const len = Math.hypot(vx, vy) || 1;
    return { x: p.x + (vx / len) * 0.6, y: p.y + (vy / len) * 0.6 };
  };
  const g = d.map(grow);
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(g[0].x, g[0].y);
  ctx.lineTo(g[1].x, g[1].y);
  ctx.lineTo(g[2].x, g[2].y);
  ctx.closePath();
  ctx.clip();
  // The affine map taking the source triangle to the destination one.
  const sx1 = s[1].x - s[0].x, sy1 = s[1].y - s[0].y, sx2 = s[2].x - s[0].x, sy2 = s[2].y - s[0].y;
  const dx1 = d[1].x - d[0].x, dy1 = d[1].y - d[0].y, dx2 = d[2].x - d[0].x, dy2 = d[2].y - d[0].y;
  const det = sx1 * sy2 - sx2 * sy1;
  if (Math.abs(det) > 1e-9) {
    const a = (dx1 * sy2 - dx2 * sy1) / det;
    const c = (dx2 * sx1 - dx1 * sx2) / det;
    const b = (dy1 * sy2 - dy2 * sy1) / det;
    const dd = (dy2 * sx1 - dy1 * sx2) / det;
    const e = d[0].x - a * s[0].x - c * s[0].y;
    const f = d[0].y - b * s[0].x - dd * s[0].y;
    ctx.transform(a, b, c, dd, e, f);
    ctx.drawImage(img, 0, 0);
  }
  ctx.restore();
}

export type Fit = 'fill' | 'fit';

export interface Artwork {
  readonly image: CanvasImageSource;
  readonly width: number;
  readonly height: number;
}

/**
 * Puts the artwork onto the screen. `quad` is in canvas pixels; `screenRatio`
 * is the screen's width over height (from its spec, else the quad's shape).
 * "fill" crops the artwork to the screen; "fit" shows all of it, with black
 * where it doesn't reach, as a screen would.
 */
export function drawArtwork(ctx: CanvasRenderingContext2D, art: Artwork, quad: readonly [XY, XY, XY, XY], screenRatio: number, fit: Fit, steps = 16, curve = 0) {
  const map = screenMap(quad, curve);
  const artRatio = art.width / art.height;
  // Source crop (image pixels) and where in the screen (0–1) it goes.
  let sx = 0, sy = 0, sw = art.width, sh = art.height;
  let u0 = 0, v0 = 0, u1 = 1, v1 = 1;
  if (fit === 'fill') {
    if (artRatio > screenRatio) {
      sw = art.height * screenRatio;
      sx = (art.width - sw) / 2;
    } else {
      sh = art.width / screenRatio;
      sy = (art.height - sh) / 2;
    }
  } else {
    if (artRatio > screenRatio) {
      const k = screenRatio / artRatio;
      v0 = (1 - k) / 2;
      v1 = 1 - v0;
    } else {
      const k = artRatio / screenRatio;
      u0 = (1 - k) / 2;
      u1 = 1 - u0;
    }
    // The screen itself, black where the artwork doesn't reach.
    ctx.save();
    ctx.beginPath();
    screenOutline(quad, curve).forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
    ctx.fillStyle = '#000';
    ctx.fill();
    ctx.restore();
  }
  if (fit === 'fill') {
    // Under the artwork, its average colour: where the triangles meet, that shows
    // through instead of the photo's old ad.
    ctx.save();
    ctx.beginPath();
    screenOutline(quad, curve).forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
    ctx.fillStyle = averageColour(art);
    ctx.fill();
    // A hair beyond the edge too, so strips of a curved screen meet without a line.
    ctx.strokeStyle = ctx.fillStyle;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
  }
  for (let i = 0; i < steps; i++) {
    for (let j = 0; j < steps; j++) {
      const ua = u0 + ((u1 - u0) * i) / steps, ub = u0 + ((u1 - u0) * (i + 1)) / steps;
      const va = v0 + ((v1 - v0) * j) / steps, vb = v0 + ((v1 - v0) * (j + 1)) / steps;
      const src = (u: number, v: number) => ({ x: sx + ((u - u0) / (u1 - u0)) * sw, y: sy + ((v - v0) / (v1 - v0)) * sh });
      const s00 = src(ua, va), s10 = src(ub, va), s11 = src(ub, vb), s01 = src(ua, vb);
      const d00 = map(ua, va), d10 = map(ub, va), d11 = map(ub, vb), d01 = map(ua, vb);
      triangle(ctx, art.image, [s00, s10, s11], [d00, d10, d11]);
      triangle(ctx, art.image, [s00, s11, s01], [d00, d11, d01]);
    }
  }
}

/** The quad's own shape, width over height, averaging opposite sides: for screens with no spec size. */
export function quadRatio(q: readonly [XY, XY, XY, XY]): number {
  const d = (a: XY, b: XY) => Math.hypot(a.x - b.x, a.y - b.y);
  const w = (d(q[0], q[1]) + d(q[3], q[2])) / 2;
  const h = (d(q[0], q[3]) + d(q[1], q[2])) / 2;
  return h > 0 ? w / h : 16 / 9;
}

/** Loads an image so a canvas can be saved after drawing it (fetched, so the API's files don't taint it). */
export async function loadImage(src: string): Promise<HTMLImageElement> {
  let url = src;
  try {
    const res = await fetch(src, { mode: 'cors' });
    // Kept for the visit: the studio may draw it again at any time.
    if (res.ok) url = URL.createObjectURL(await res.blob());
  } catch {
    /* Fall back to loading it directly. */
  }
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.decoding = 'async';
  img.src = url;
  await img.decode();
  return img;
}

/* ---------- Screens of several panels ---------- */

/** One panel of a screen, in the artwork's pixels (from the spec's screen layout). */
export interface PanelRect {
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Each panel's corners, laid out inside the whole screen's corners as the
 * spec's layout places it (so staggered panels start staggered). The user
 * then moves any panel that hangs differently in the photo.
 */
export function layoutPanels(outer: Quad, panels: readonly PanelRect[], width: number, height: number): Quad[] {
  const at = (u: number, v: number): Pt => {
    const [tl, tr, br, bl] = outer;
    const top = [tl[0] + (tr[0] - tl[0]) * u, tl[1] + (tr[1] - tl[1]) * u];
    const bot = [bl[0] + (br[0] - bl[0]) * u, bl[1] + (br[1] - bl[1]) * u];
    return [top[0] + (bot[0] - top[0]) * v, top[1] + (bot[1] - top[1]) * v];
  };
  return panels.map((p) => {
    const u0 = p.x / width, u1 = (p.x + p.width) / width, v0 = p.y / height, v1 = (p.y + p.height) / height;
    return [at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1)] as Quad;
  });
}

/**
 * The artwork cut into its panels: first fitted to the whole canvas (the
 * spec's size) as the template does, then each panel's part cut out.
 */
export function panelArtworks(art: Artwork, fit: Fit, panels: readonly PanelRect[], width: number, height: number): Artwork[] {
  const k = Math.min(1, 2400 / Math.max(width, height));
  const W = Math.max(1, Math.round(width * k));
  const H = Math.max(1, Math.round(height * k));
  const whole = document.createElement('canvas');
  whole.width = W;
  whole.height = H;
  const ctx = whole.getContext('2d');
  if (!ctx) return [];
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  const s = fit === 'fill' ? Math.max(W / art.width, H / art.height) : Math.min(W / art.width, H / art.height);
  const dw = art.width * s, dh = art.height * s;
  ctx.drawImage(art.image, (W - dw) / 2, (H - dh) / 2, dw, dh);
  return panels.map((p) => {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(p.width * k));
    c.height = Math.max(1, Math.round(p.height * k));
    c.getContext('2d')?.drawImage(whole, p.x * k, p.y * k, p.width * k, p.height * k, 0, 0, c.width, c.height);
    return { image: c, width: c.width, height: c.height };
  });
}
