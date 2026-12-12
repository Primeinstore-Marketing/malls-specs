/**
 * Finds the screen in a photo of a mall: the four corners of the brightest,
 * best-edged four-sided shape, of about the screen's shape.
 *
 * How: the photo is shrunk to ~512 px, edges are found (Sobel), and straight
 * lines are pulled out of them (a Hough transform): near-horizontal ones,
 * which tilt with perspective, and near-vertical ones, which barely do.
 * Every pair of top/bottom lines with every pair of left/right lines is a
 * candidate; each is scored by how much of its four sides runs along a real
 * edge, how the inside differs from just outside (a screen glows, or is dark,
 * against its surroundings), and how close its shape is to the screen's.
 * An optional hint (the AI's rough box) favours candidates that overlap it.
 *
 * Pure: give it RGBA pixels; it returns corners in the same pixels.
 */

export type Pt = readonly [number, number];
export type Quad = readonly [Pt, Pt, Pt, Pt]; // top-left, top-right, bottom-right, bottom-left

export interface Pixels {
  readonly data: Uint8ClampedArray | Uint8Array;
  readonly width: number;
  readonly height: number;
}

export interface Found {
  readonly quad: Quad;
  /** 0–1: how sure; under ~0.35 it's a guess. */
  readonly score: number;
}

interface Line {
  /** Normal form: x·cos t + y·sin t = r. */
  readonly t: number;
  readonly r: number;
  readonly votes: number;
}

const MAX = 512;

function gray(px: Pixels, scale: number) {
  const w = Math.max(8, Math.round(px.width * scale));
  const h = Math.max(8, Math.round(px.height * scale));
  const g = new Float32Array(w * h);
  const vivid = new Float32Array(w * h);
  // Box-average the source pixels that fall in each small pixel.
  const sx = px.width / w;
  const sy = px.height / h;
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y * sy);
    const y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * sx);
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx));
      let s = 0;
      let v = 0;
      let n = 0;
      for (let yy = y0; yy < y1; yy += 1) {
        for (let xx = x0; xx < x1; xx += 1) {
          const i = (yy * px.width + xx) * 4;
          const r = px.data[i], gg = px.data[i + 1], b = px.data[i + 2];
          s += 0.299 * r + 0.587 * gg + 0.114 * b;
          v += Math.max(r, gg, b) - Math.min(r, gg, b);
          n += 1;
        }
      }
      g[y * w + x] = s / n;
      vivid[y * w + x] = v / n;
    }
  }
  return { g, vivid, w, h };
}

function sobel(g: Float32Array, w: number, h: number) {
  const gx = new Float32Array(w * h);
  const gy = new Float32Array(w * h);
  const mag = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const a = g[i - w - 1], b = g[i - w], c = g[i - w + 1], d = g[i - 1], f = g[i + 1], k = g[i + w - 1], l = g[i + w], m = g[i + w + 1];
      const X = c + 2 * f + m - a - 2 * d - k;
      const Y = k + 2 * l + m - a - 2 * b - c;
      gx[i] = X;
      gy[i] = Y;
      mag[i] = Math.hypot(X, Y);
    }
  }
  return { gx, gy, mag };
}

/** Strong straight lines at angles (of the line's normal) within [lo, hi]. */
function lines(e: ReturnType<typeof sobel>, w: number, h: number, thresh: number, lo: number, hi: number, keep: number): Line[] {
  const step = (1 * Math.PI) / 180;
  const ts: number[] = [];
  for (let t = lo; t <= hi + 1e-9; t += step) ts.push(t);
  const diag = Math.ceil(Math.hypot(w, h));
  const acc = new Float32Array(ts.length * (2 * diag + 1));
  const cos = ts.map(Math.cos);
  const sin = ts.map(Math.sin);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const m = e.mag[i];
      if (m < thresh) continue;
      // Only pixels whose edge runs along this family of lines.
      const ang = Math.atan2(e.gy[i], e.gx[i]);
      for (let k = 0; k < ts.length; k++) {
        const align = Math.abs(Math.cos(ang - ts[k]));
        if (align < 0.92) continue;
        const r = Math.round(x * cos[k] + y * sin[k]) + diag;
        acc[k * (2 * diag + 1) + r] += Math.min(m, thresh * 4) / thresh;
      }
    }
  }
  // Peaks, with nearby lines suppressed.
  const peaks: Line[] = [];
  const R = 2 * diag + 1;
  for (let k = 0; k < ts.length; k++) {
    for (let r = 1; r < R - 1; r++) {
      const v = acc[k * R + r];
      if (v < 6) continue;
      if (v < acc[k * R + r - 1] || v < acc[k * R + r + 1]) continue;
      peaks.push({ t: ts[k], r: r - diag, votes: v });
    }
  }
  peaks.sort((a, b) => b.votes - a.votes);
  const out: Line[] = [];
  for (const p of peaks) {
    if (out.some((q) => Math.abs(q.r - p.r) < 4 && Math.abs(q.t - p.t) < 4 * step)) continue;
    out.push(p);
    if (out.length >= keep) break;
  }
  return out;
}

function meet(a: Line, b: Line): Pt | null {
  const det = Math.cos(a.t) * Math.sin(b.t) - Math.sin(a.t) * Math.cos(b.t);
  if (Math.abs(det) < 1e-6) return null;
  const x = (a.r * Math.sin(b.t) - b.r * Math.sin(a.t)) / det;
  const y = (b.r * Math.cos(a.t) - a.r * Math.cos(b.t)) / det;
  return [x, y];
}

/** Share of a side's length that runs along an edge facing across it. */
function support(e: ReturnType<typeof sobel>, w: number, h: number, p: Pt, q: Pt, thresh: number): number {
  const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
  const n = Math.max(8, Math.round(len / 2));
  const nx = -(q[1] - p[1]) / len;
  const ny = (q[0] - p[0]) / len;
  let hit = 0;
  for (let s = 0; s <= n; s++) {
    const fx = p[0] + ((q[0] - p[0]) * s) / n;
    const fy = p[1] + ((q[1] - p[1]) * s) / n;
    let best = 0;
    // Allow a pixel either side: the line is fitted, the edge is blurred.
    for (let o = -1; o <= 1; o++) {
      const x = Math.round(fx + nx * o);
      const y = Math.round(fy + ny * o);
      if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) continue;
      const i = y * w + x;
      const m = e.mag[i];
      if (m < thresh * 0.6) continue;
      const align = Math.abs(e.gx[i] * nx + e.gy[i] * ny) / (m || 1);
      if (align > 0.8) best = 1;
    }
    hit += best;
  }
  return hit / (n + 1);
}

/** Mean brightness inside a quad, and in a thin band just outside it. */
function contrast(g: Float32Array, vivid: Float32Array, w: number, h: number, quad: Quad): number {
  const [tl, tr, br, bl] = quad;
  const at = (u: number, v: number): Pt => {
    const top: Pt = [tl[0] + (tr[0] - tl[0]) * u, tl[1] + (tr[1] - tl[1]) * u];
    const bot: Pt = [bl[0] + (br[0] - bl[0]) * u, bl[1] + (br[1] - bl[1]) * u];
    return [top[0] + (bot[0] - top[0]) * v, top[1] + (bot[1] - top[1]) * v];
  };
  const sample = (u: number, v: number, from = g) => {
    const [x, y] = at(u, v);
    const xi = Math.round(x);
    const yi = Math.round(y);
    if (xi < 0 || yi < 0 || xi >= w || yi >= h) return null;
    return from[yi * w + xi];
  };
  let si = 0, ni = 0, so = 0, no = 0, vi = 0, sq = 0;
  for (let a = 0; a <= 10; a++) {
    for (let b = 0; b <= 10; b++) {
      const v = sample(0.1 + 0.08 * a, 0.1 + 0.08 * b);
      if (v != null) { si += v; sq += v * v; ni += 1; vi += sample(0.1 + 0.08 * a, 0.1 + 0.08 * b, vivid) ?? 0; }
    }
    for (const [u, v] of [[a / 10, -0.12], [a / 10, 1.12], [-0.08, a / 10], [1.08, a / 10]] as const) {
      const s = sample(u, v);
      if (s != null) { so += s; no += 1; }
    }
  }
  if (!ni || !no) return 0;
  // A screen stands out from what's around it, shows a picture (texture) and is usually colourful.
  const stand = Math.min(1, Math.abs(si / ni - so / no) / 60);
  const texture = Math.min(1, Math.sqrt(Math.max(0, sq / ni - (si / ni) ** 2)) / 45);
  const colour = Math.min(1, vi / ni / 70);
  return 0.45 * stand + 0.3 * texture + 0.25 * colour;
}

function area(q: Quad): number {
  let s = 0;
  for (let i = 0; i < 4; i++) {
    const [x1, y1] = q[i];
    const [x2, y2] = q[(i + 1) % 4];
    s += x1 * y2 - x2 * y1;
  }
  return Math.abs(s) / 2;
}

function convex(q: Quad): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
    const z = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(z) < 1e-9) return false;
    const s = Math.sign(z);
    if (sign && s !== sign) return false;
    sign = s;
  }
  return true;
}

const bbox = (q: Quad) => {
  const xs = q.map((p) => p[0]);
  const ys = q.map((p) => p[1]);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
};

function overlap(a: Quad, b: Quad): number {
  const A = bbox(a), B = bbox(b);
  const iw = Math.max(0, Math.min(A.x1, B.x1) - Math.max(A.x0, B.x0));
  const ih = Math.max(0, Math.min(A.y1, B.y1) - Math.max(A.y0, B.y0));
  const i = iw * ih;
  const u = (A.x1 - A.x0) * (A.y1 - A.y0) + (B.x1 - B.x0) * (B.y1 - B.y0) - i;
  return u > 0 ? i / u : 0;
}

/**
 * The likeliest screens in the photo, best first (distinct ones only).
 * `ratio` is the screen's width ÷ height (16/9 for 1920 × 1080); `hint` is a
 * rough quad in the photo's pixels, from the AI.
 */
export function detectScreens(px: Pixels, opts: { ratio?: number | null; hint?: Quad | null; max?: number } = {}): Found[] {
  const all = [...search(px, opts.ratio ?? null, opts.hint ?? null)];
  if (opts.hint) {
    // Look again close up around the AI's box: there, the screen's edges are the strongest
    // lines, not the mall's ceilings and balustrades. AI boxes tend to sit high, so reach further down.
    const b = bbox(opts.hint);
    const bw = b.x1 - b.x0, bh = b.y1 - b.y0;
    const x0 = Math.max(0, Math.floor(b.x0 - bw * 0.45)), x1 = Math.min(px.width, Math.ceil(b.x1 + bw * 0.45));
    const y0 = Math.max(0, Math.floor(b.y0 - bh * 0.6)), y1 = Math.min(px.height, Math.ceil(b.y1 + bh * 1.1));
    if (x1 - x0 > 32 && y1 - y0 > 32) {
      const crop = cropPixels(px, x0, y0, x1 - x0, y1 - y0);
      const local = opts.hint.map(([x, y]) => [x - x0, y - y0]) as unknown as Quad;
      for (const f of search(crop, opts.ratio ?? null, local)) all.push({ quad: f.quad.map(([x, y]) => [x + x0, y + y0]) as unknown as Quad, score: f.score });
    }
  }
  all.sort((x, y) => y.score - x.score);
  const out: Found[] = [];
  for (const f of all) {
    if (out.some((o) => overlap(o.quad, f.quad) > 0.5)) continue;
    out.push(f);
    if (out.length >= (opts.max ?? 3)) break;
  }
  return out;
}

/**
 * The screen near a rough quad only (a panel laid out from the screen's
 * layout): searches close around it and returns the best match, or null if
 * nothing there looks like a screen of that shape.
 */
export function detectNear(px: Pixels, near: Quad, ratio: number | null): Found | null {
  const b = bbox(near);
  const bw = b.x1 - b.x0, bh = b.y1 - b.y0;
  const x0 = Math.max(0, Math.floor(b.x0 - bw * 0.35)), x1 = Math.min(px.width, Math.ceil(b.x1 + bw * 0.35));
  const y0 = Math.max(0, Math.floor(b.y0 - bh * 0.3)), y1 = Math.min(px.height, Math.ceil(b.y1 + bh * 0.3));
  if (x1 - x0 < 24 || y1 - y0 < 24) return null;
  const crop = cropPixels(px, x0, y0, x1 - x0, y1 - y0);
  const local = near.map(([x, y]) => [x - x0, y - y0]) as unknown as Quad;
  // Stay close to where the panel was laid out: a snap fixes the edges, it doesn't jump to another shape.
  let best: Found | null = null;
  let bestRank = 0;
  for (const f of search(crop, ratio, local, true)) {
    const iou = overlap(f.quad, local);
    if (iou < 0.6) continue;
    const rank = f.score * iou * iou;
    if (rank > bestRank) {
      best = f;
      bestRank = rank;
    }
  }
  return best ? { quad: best.quad.map(([x, y]) => [x + x0, y + y0]) as unknown as Quad, score: best.score } : null;
}

function cropPixels(px: Pixels, x0: number, y0: number, w: number, h: number): Pixels {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) data.set(px.data.subarray(((y0 + y) * px.width + x0) * 4, ((y0 + y) * px.width + x0 + w) * 4), y * w * 4);
  return { data, width: w, height: h };
}

function search(px: Pixels, ratio: number | null, hintPx: Quad | null, many = false): Found[] {
  const opts = { ratio, hint: hintPx };
  const scale = Math.min(1, MAX / Math.max(px.width, px.height));
  const { g, vivid, w, h } = gray(px, scale);
  const e = sobel(g, w, h);
  // Edge threshold: the 85th percentile of edge strength, so dim photos work too.
  const sorted = Float32Array.from(e.mag).sort();
  const thresh = Math.max(20, sorted[Math.floor(sorted.length * 0.85)]);

  const deg = Math.PI / 180;
  // Horizontal sides: the normal points up/down, tilted up to ±28° by perspective.
  const horiz = lines(e, w, h, thresh, 90 * deg - 28 * deg, 90 * deg + 28 * deg, 28);
  // Vertical sides: the normal points left/right, within ±10°.
  const vert = lines(e, w, h, thresh, -10 * deg, 10 * deg, 28);
  const hint = opts.hint ? (opts.hint.map(([x, y]) => [x * scale, y * scale]) as unknown as Quad) : null;
  const imgArea = w * h;

  const found: { quad: Quad; score: number }[] = [];
  for (let a = 0; a < horiz.length; a++) {
    for (let b = 0; b < horiz.length; b++) {
      if (a === b) continue;
      const top = horiz[a], bot = horiz[b];
      for (let c = 0; c < vert.length; c++) {
        for (let d = 0; d < vert.length; d++) {
          if (c === d) continue;
          const left = vert[c], right = vert[d];
          const tl = meet(top, left), tr = meet(top, right), br = meet(bot, right), bl = meet(bot, left);
          if (!tl || !tr || !br || !bl) continue;
          const quad: Quad = [tl, tr, br, bl];
          // Right way round and on the photo (a little overhang allowed).
          if (tr[0] <= tl[0] + 6 || br[0] <= bl[0] + 6 || bl[1] <= tl[1] + 6 || br[1] <= tr[1] + 6) continue;
          if (quad.some(([x, y]) => x < -2 || y < -2 || x > w + 2 || y > h + 2)) continue;
          if (!convex(quad)) continue;
          const ar = area(quad) / imgArea;
          if (ar < 0.004 || ar > 0.7) continue;
          // Top and bottom shouldn't cross over; left and right roughly parallel.
          if (Math.abs(left.t - right.t) > 8 * deg) continue;
          const sides = [support(e, w, h, tl, tr, thresh), support(e, w, h, tr, br, thresh), support(e, w, h, br, bl, thresh), support(e, w, h, bl, tl, thresh)];
          const minSide = Math.min(...sides);
          if (minSide < 0.3) continue;
          const edge = (sides.reduce((s, v) => s + v, 0) / 4) * 0.6 + minSide * 0.4;
          // Shape: average width over average height, against the screen's.
          const wAvg = (Math.hypot(tr[0] - tl[0], tr[1] - tl[1]) + Math.hypot(br[0] - bl[0], br[1] - bl[1])) / 2;
          const hAvg = (Math.hypot(bl[0] - tl[0], bl[1] - tl[1]) + Math.hypot(br[0] - tr[0], br[1] - tr[1])) / 2;
          const shape = opts.ratio ? Math.exp(-Math.abs(Math.log(wAvg / hAvg / opts.ratio)) * 1.6) : 1;
          const glow = contrast(g, vivid, w, h, quad);
          // Bigger shapes are likelier the screen than a vent or a sign, up to a point.
          const size = Math.min(1, Math.sqrt(ar / 0.06));
          const near = hint ? 0.3 + 0.7 * Math.min(1, overlap(quad, hint) * 1.6) : 1;
          const score = edge * (0.35 + 0.65 * shape) * (0.25 + 0.75 * glow) * (0.55 + 0.45 * size) * near;
          found.push({ quad, score });
        }
      }
    }
  }
  found.sort((x, y) => y.score - x.score);
  const out: Found[] = [];
  for (const f of found) {
    // Distinct guesses, unless the caller wants every close variant to choose from.
    if (!many && out.some((o) => overlap(o.quad, f.quad) > 0.5)) continue;
    out.push({ quad: f.quad.map(([x, y]) => [x / scale, y / scale]) as unknown as Quad, score: Math.min(1, f.score) });
    if (out.length >= (many ? 80 : 6)) break;
  }
  return out;
}
