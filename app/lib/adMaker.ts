/**
 * Sets an AI-made ad: the AI's picture, cropped to the screen, with the
 * headline, subline and call to action over a soft panel in the brand's
 * colour, and the brand's logo if one was given. Done in the browser so the
 * words are always spelt right and can be edited without asking the AI again.
 */

export interface AdWords {
  readonly brand: string;
  readonly headline: string;
  readonly subline: string;
  readonly cta: string;
  readonly background: string;
  readonly text: string;
  readonly accent: string;
  readonly side: 'left' | 'right' | 'top' | 'bottom';
}

const FONT = '"Helvetica Neue", Helvetica, Arial, system-ui, sans-serif';

function rgba(hex: string, a: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

function luminance(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

/** Lines of `text` at `size` that fit `width`. */
function wrap(ctx: CanvasRenderingContext2D, text: string, size: number, weight: number, width: number): string[] {
  ctx.font = `${weight} ${size}px ${FONT}`;
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width <= width || !line) line = next;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** The biggest size, from `start` down, at which `text` fits in `maxLines` lines of `width`. */
function fit(ctx: CanvasRenderingContext2D, text: string, start: number, weight: number, width: number, maxLines: number) {
  for (let size = start; size > 10; size *= 0.92) {
    const lines = wrap(ctx, text, size, weight, width);
    if (lines.length <= maxLines && lines.every((l) => ctx.measureText(l).width <= width)) return { size, lines };
  }
  return { size: 10, lines: wrap(ctx, text, 10, weight, width) };
}

/** Draws the ad at width × height. */
export function drawAd(ctx: CanvasRenderingContext2D, picture: CanvasImageSource & { width: number; height: number }, w: AdWords, width: number, height: number, logo?: (CanvasImageSource & { width: number; height: number }) | null) {
  // The picture, covering the frame.
  const k = Math.max(width / picture.width, height / picture.height);
  const pw = picture.width * k;
  const ph = picture.height * k;
  // Keep the side the words go on clear: push the picture away from it.
  const px = w.side === 'left' ? width - pw : w.side === 'right' ? 0 : (width - pw) / 2;
  const py = w.side === 'top' ? height - ph : w.side === 'bottom' ? 0 : (height - ph) / 2;
  ctx.fillStyle = w.background;
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(picture, px, py, pw, ph);

  const across = w.side === 'left' || w.side === 'right';
  // A soft panel in the brand's colour under the words.
  const g = across
    ? ctx.createLinearGradient(w.side === 'left' ? 0 : width, 0, w.side === 'left' ? width * 0.62 : width * 0.38, 0)
    : ctx.createLinearGradient(0, w.side === 'bottom' ? height : 0, 0, w.side === 'bottom' ? height * 0.4 : height * 0.6);
  g.addColorStop(0, rgba(w.background, 0.96));
  g.addColorStop(0.62, rgba(w.background, 0.85));
  g.addColorStop(1, rgba(w.background, 0));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, width, height);

  // The text block.
  const short = Math.min(width, height);
  const pad = short * 0.08;
  const boxW = across ? width * 0.44 - pad : width - pad * 2;
  const boxX = w.side === 'right' ? width - pad - boxW : pad;
  const head = fit(ctx, w.headline, across ? height * 0.13 : width * 0.15, 800, boxW, 3);
  const sub = w.subline ? fit(ctx, w.subline, Math.max(head.size * 0.42, short * 0.05), 500, boxW, 3) : { size: 0, lines: [] as string[] };
  const ctaSize = Math.max(short * 0.036, head.size * 0.3);
  const logoH = logo ? short * (across ? 0.12 : 0.08) : 0;
  const gap = head.size * 0.35;
  const blockH = (logo ? logoH + gap * 1.4 : 0) + head.lines.length * head.size * 1.04 + (sub.lines.length ? gap + sub.lines.length * sub.size * 1.3 : 0) + (w.cta ? gap * 1.6 + ctaSize * 2.4 : 0);
  let y = across ? (height - blockH) / 2 : w.side === 'bottom' ? height - pad - blockH : pad;
  const centre = !across;
  const xAt = (lineW: number) => (centre ? boxX + (boxW - lineW) / 2 : boxX);

  if (logo) {
    const lw = (logo.width / logo.height) * logoH;
    ctx.drawImage(logo, xAt(Math.min(lw, boxW)), y, Math.min(lw, boxW), logoH * Math.min(1, boxW / lw));
    y += logoH + gap * 1.4;
  }
  ctx.textBaseline = 'top';
  ctx.fillStyle = w.text;
  ctx.font = `800 ${head.size}px ${FONT}`;
  for (const line of head.lines) {
    ctx.fillText(line, xAt(ctx.measureText(line).width), y);
    y += head.size * 1.04;
  }
  if (sub.lines.length) {
    y += gap;
    ctx.font = `500 ${sub.size}px ${FONT}`;
    ctx.globalAlpha = 0.9;
    for (const line of sub.lines) {
      ctx.fillText(line, xAt(ctx.measureText(line).width), y);
      y += sub.size * 1.3;
    }
    ctx.globalAlpha = 1;
  }
  if (w.cta) {
    y += gap * 1.6;
    ctx.font = `700 ${ctaSize}px ${FONT}`;
    const tw = ctx.measureText(w.cta).width;
    const bw = tw + ctaSize * 2;
    const bh = ctaSize * 2.4;
    const bx = xAt(bw);
    ctx.fillStyle = w.accent;
    ctx.beginPath();
    ctx.roundRect(bx, y, bw, bh, bh / 2);
    ctx.fill();
    ctx.fillStyle = luminance(w.accent) > 0.45 ? '#111111' : '#ffffff';
    ctx.fillText(w.cta, bx + ctaSize, y + (bh - ctaSize) / 2);
  }
}

/** The ad as a picture the studio can put on a screen. */
export async function composeAd(picture: HTMLImageElement, words: AdWords, width: number, height: number, logo?: HTMLImageElement | null): Promise<{ image: HTMLImageElement; blob: Blob }> {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('no canvas');
  drawAd(ctx, picture, words, width, height, logo);
  const blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/jpeg', 0.92));
  if (!blob) throw new Error('no image');
  const image = new Image();
  image.src = URL.createObjectURL(blob);
  await image.decode();
  return { image, blob };
}
