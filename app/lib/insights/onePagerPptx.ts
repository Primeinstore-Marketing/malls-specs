'use client';

/**
 * A mall's one-pager as a one-slide PowerPoint (16:9, like the product fact
 * sheets), from the same content as the page and its PDF. Square corners and
 * plain shapes only, so Mac and iPhone previews draw it the same as
 * PowerPoint does (see deck.ts).
 */
import { LOGO_RATIO, logo, picture, pptxBlob, saveBlob } from '@/lib/portal/deck';
import type { OnePagerContent } from './onePager';

const NAVY = '1B3769';
const BLUE = '2861FD';
const INK = '0D1E3F';
const MUTED = '4B5870';
const SOFT = 'F1F4FC';
const LINE = 'D5DBE8';
const PALE = 'C9D3EA';
const FONT = 'Arial';
const W = 13.333;
const H = 7.5;
const PANEL = 4.6;

type Slide = { addText: (t: unknown, o: unknown) => void; addShape: (s: unknown, o: unknown) => void; addImage: (o: unknown) => void; background?: unknown; addNotes: (n: string) => void };

export async function buildOnePager(c: OnePagerContent): Promise<{ blob: Blob; fileName: string }> {
  const { default: PptxGenJS } = await import('pptxgenjs');
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.company = 'Primedia Malls';
  pptx.title = `${c.name} – fact sheet`;
  const slide = pptx.addSlide() as unknown as Slide;
  slide.background = { color: 'FFFFFF' };
  const rect = pptx.ShapeType.rect;
  const text = (t: string | { text: string; options?: Record<string, unknown> }[], o: Record<string, unknown>) => slide.addText(t, { fontFace: FONT, margin: 0, valign: 'top', ...o });
  const box = (x: number, y: number, w: number, h: number, fill: string, extra: Record<string, unknown> = {}) =>
    slide.addShape(rect, { x, y, w, h, fill: { color: fill, ...(extra.transparency != null ? { transparency: extra.transparency } : {}) }, line: extra.line ? { color: extra.line as string, width: 1 } : { type: 'none' } });

  /* Photo panel */
  box(0, 0, PANEL, H, NAVY);
  const pic = c.photo ? await picture(c.photo, PANEL, H) : null;
  if (pic) {
    slide.addImage({ data: pic.data, x: 0, y: 0, w: PANEL, h: H });
    box(0, 0, PANEL, H, NAVY, { transparency: 55 });
    box(0, 3.9, PANEL, H - 3.9, INK, { transparency: 12 });
  } else {
    box(0, 4.6, PANEL, H - 4.6, INK, { transparency: 40 });
  }
  const white = await logo('/brand/logo-white-deck.png');
  if (white) slide.addImage({ data: white, x: 0.45, y: 0.5, w: 0.36 * LOGO_RATIO, h: 0.36 });
  text(c.kicker.toUpperCase(), { x: 0.45, y: 4.3, w: PANEL - 0.7, h: 0.3, fontSize: 10, bold: true, color: 'DDE3F0', charSpacing: 1.5, fit: 'shrink' });
  // Big for one-word names; a size that keeps two lines inside the box for the rest.
  const nameSize = c.name.length <= 10 ? 52 : c.name.length <= 18 ? 40 : c.name.length <= 28 ? 34 : 28;
  text(c.name, { x: 0.45, y: 4.62, w: PANEL - 0.7, h: 1.4, fontSize: nameSize, bold: true, color: 'FFFFFF', valign: 'bottom', fit: 'shrink' });
  text(c.intro, { x: 0.45, y: 6.12, w: PANEL - 0.8, h: 1.0, fontSize: 14, color: 'FFFFFF', fit: 'shrink' });

  /* Headline numbers: three equal columns */
  const X = 5.02;
  const R = W - 0.42;
  const RW = R - X;
  text(c.eyebrow.toUpperCase(), { x: X, y: 0.42, w: RW, h: 0.3, fontSize: 12, bold: true, color: BLUE, charSpacing: 3 });
  const cw = RW / 3;
  c.stats.forEach((s, i) => {
    const x = X + i * cw + (i ? 0.25 : 0);
    if (i) box(X + i * cw, 0.82, 0.015, 0.85, LINE);
    text(s.value, { x, y: 0.75, w: cw - 0.3, h: 0.68, fontSize: 38, bold: true, color: BLUE, fit: 'shrink' });
    text(s.label.toUpperCase(), { x, y: 1.45, w: cw - 0.3, h: 0.26, fontSize: 10.5, bold: true, color: INK, charSpacing: 1.5, fit: 'shrink' });
  });
  text(c.source, { x: X, y: 1.84, w: RW, h: 0.22, fontSize: 9, italic: true, color: MUTED });

  /* Who shops here: chart and audience, one height */
  const top = 2.22;
  const rowH = 1.56;
  const half = (RW - 0.2) / 2;
  box(X, top, half, rowH, 'FFFFFF', { line: LINE });
  text((c.chart?.title ?? 'Shoppers').toUpperCase(), { x: X + 0.18, y: top + 0.14, w: half - 0.36, h: 0.22, fontSize: 10, bold: true, color: INK, charSpacing: 1.5, fit: 'shrink' });
  if (c.chart) {
    const bars = c.chart.bars;
    const max = Math.max(1, ...bars.map((b) => b.pct));
    const slot = (half - 0.36) / bars.length;
    const bw = Math.min(0.46, slot * 0.58);
    const base = top + rowH - 0.32;
    bars.forEach((b, i) => {
      const cx = X + 0.18 + i * slot + slot / 2;
      const h = Math.max(0.02, (b.pct / max) * 0.6);
      box(cx - bw / 2, base - h, bw, h, BLUE);
      text(`${b.pct}%`, { x: cx - slot / 2, y: base - h - 0.2, w: slot, h: 0.18, fontSize: 8.5, bold: true, color: INK, align: 'center' });
      text(b.label, { x: cx - slot / 2, y: base + 0.05, w: slot, h: 0.2, fontSize: 9, color: MUTED, align: 'center' });
    });
    box(X + 0.18, base, half - 0.36, 0.012, INK);
  } else {
    text('Shopper profile on request.', { x: X + 0.18, y: top + 0.5, w: half - 0.36, h: 0.3, fontSize: 11, color: MUTED });
  }
  const ax = X + half + 0.2;
  const a = c.audience;
  box(ax, top, half, rowH, SOFT);
  text('AUDIENCE', { x: ax + 0.22, y: top + 0.14, w: half - 0.44, h: 0.22, fontSize: 10, bold: true, color: BLUE, charSpacing: 2 });
  let fy = top + 0.42;
  if (a.female != null && a.male != null) {
    text(`Women ${a.female}%`, { x: ax + 0.22, y: fy, w: (half - 0.44) / 2, h: 0.22, fontSize: 11, bold: true, color: INK });
    text(`Men ${a.male}%`, { x: ax + 0.22 + (half - 0.44) / 2, y: fy, w: (half - 0.44) / 2, h: 0.22, fontSize: 11, bold: true, color: INK, align: 'right' });
    const bw = half - 0.44;
    box(ax + 0.22, fy + 0.26, bw * (a.female / 100), 0.08, BLUE);
    box(ax + 0.22 + bw * (a.female / 100) + 0.02, fy + 0.26, Math.max(0, bw * (a.male / 100) - 0.02), 0.08, NAVY);
    fy += 0.46;
  }
  const fw = (half - 0.44) / 4;
  a.facts.forEach((f, i) => {
    const x = ax + 0.22 + i * fw;
    text(f.value, { x, y: fy, w: fw - 0.05, h: 0.28, fontSize: 14, bold: true, color: NAVY, fit: 'shrink' });
    text(f.label, { x, y: fy + 0.28, w: fw - 0.08, h: 0.3, fontSize: 8, color: MUTED, fit: 'shrink' });
  });

  /* Media and why this mall: two equal cards */
  const cy = 4.08;
  const ch = H - cy - 0.42;
  const badge = (x: number, y: number, glyph: string) => {
    box(x, y, 0.46, 0.46, BLUE, { line: 'FFFFFF' });
    text(glyph, { x, y, w: 0.46, h: 0.46, fontSize: 16, bold: true, color: 'FFFFFF', align: 'center', valign: 'middle' });
  };
  box(X, cy, half, ch, SOFT);
  badge(X - 0.12, cy - 0.2, '▭');
  text('MEDIA IN THIS MALL', { x: X + 0.5, y: cy + 0.17, w: half - 0.7, h: 0.28, fontSize: 12, bold: true, color: INK, charSpacing: 2.5 });
  let y = cy + 0.58;
  // As many kinds of screen as fit above "Every booking includes".
  const fits = Math.max(1, Math.floor((cy + ch - 1.02 - 0.1 - y) / 0.64));
  const media = c.media.slice(0, fits);
  const more = c.moreMedia + c.media.length - media.length;
  media.forEach((m, i) => {
    if (i) box(X + 0.25, y - 0.06, half - 0.5, 0.01, LINE);
    text(String(m.count), { x: X + 0.25, y, w: 0.5, h: 0.42, fontSize: 24, bold: true, color: BLUE });
    text(m.title, { x: X + 0.8, y, w: half - 1.05, h: 0.24, fontSize: 12, bold: true, color: NAVY });
    text(m.where, { x: X + 0.8, y: y + 0.24, w: half - 1.05, h: 0.34, fontSize: 9.5, color: INK, fit: 'shrink' });
    y += 0.64;
  });
  if (more) text(`+ ${more} more kind${more === 1 ? '' : 's'} of screen`, { x: X + 0.8, y: y - 0.04, w: half - 1.05, h: 0.2, fontSize: 9.5, bold: true, color: BLUE });
  // What every booking gets, pinned to the bottom of the card.
  const by = cy + ch - 1.02;
  box(X + 0.25, by - 0.08, half - 0.5, 0.01, LINE);
  text('EVERY BOOKING INCLUDES', { x: X + 0.25, y: by, w: half - 0.5, h: 0.2, fontSize: 9, bold: true, color: INK, charSpacing: 1.5 });
  c.promises.forEach((p, i) => {
    text([{ text: '✓  ', options: { color: BLUE, bold: true } }, { text: p, options: { color: NAVY, bold: true } }], { x: X + 0.25, y: by + 0.24 + i * 0.24, w: half - 0.5, h: 0.22, fontSize: 10.5 });
  });

  const wx = X + half + 0.2;
  box(wx, cy, half, ch, NAVY);
  badge(wx - 0.12, cy - 0.2, '✓');
  text('WHY THIS MALL', { x: wx + 0.5, y: cy + 0.17, w: half - 0.7, h: 0.28, fontSize: 12, bold: true, color: 'FFFFFF', charSpacing: 2.5 });
  // Each point as tall as its text (about 57 characters a line at this size, to be safe), the spare room shared out between them.
  const perLine = Math.floor((half - 0.5) * 16);
  const heights = c.why.map((p) => 0.27 + Math.ceil(p.text.length / perLine) * 0.16);
  const spare = Math.max(0, ch - 0.66 - heights.reduce((s, h) => s + h, 0)) / Math.max(1, c.why.length);
  let py = cy + 0.6;
  c.why.forEach((p, i) => {
    if (i) box(wx + 0.25, py - 0.06, half - 0.5, 0.01, '4A6290');
    text(p.title, { x: wx + 0.25, y: py, w: half - 0.5, h: 0.24, fontSize: 12, bold: true, color: 'FFFFFF' });
    text(p.text, { x: wx + 0.25, y: py + 0.25, w: half - 0.5, h: heights[i] - 0.25, fontSize: 9, color: PALE });
    py += heights[i] + spare;
  });

  text(c.footnote, { x: X, y: H - 0.3, w: RW, h: 0.16, fontSize: 7.5, color: MUTED });

  slide.addNotes(`${c.name}: mall fact sheet. ${c.source} ${c.footnote}`);
  const fileName = `${c.name.replace(/[\\/:*?"<>|]+/g, '').trim()} — Primedia Malls fact sheet.pptx`;
  return { blob: await pptxBlob(pptx as never), fileName };
}

export async function downloadOnePager(c: OnePagerContent): Promise<string> {
  const { blob, fileName } = await buildOnePager(c);
  saveBlob(blob, fileName);
  return fileName;
}
