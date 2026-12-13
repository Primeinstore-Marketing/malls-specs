/**
 * Draws a mock-up in one go: the photo, the ad on the screen (or on each
 * panel), and whatever stands in front of the screen. For previews of many
 * screens at once; the studio draws its own, with its tools.
 */
import { drawArtwork, panelArtworks, quadRatio, screenOutline } from './mockup';
import type { Artwork, Fit, PanelRect, Quad } from './mockup';

type XY = { x: number; y: number };
const toPx = (q: Quad, w: number, h: number) => q.map(([x, y]) => ({ x: x * w, y: y * h })) as [XY, XY, XY, XY];

export interface Scene {
  readonly photo: HTMLImageElement;
  /** From a Photoshop master: drawn over the ad. */
  readonly overlay: HTMLImageElement | null;
  readonly corners: Quad;
  readonly curve: number;
  /** Each panel's corners, for a screen of several panels. */
  readonly panels: readonly Quad[] | null;
  /** More screens showing the same ad. */
  readonly copies: readonly Quad[];
  readonly layout: readonly PanelRect[] | null;
  /** The spec's size, in pixels. */
  readonly screen: { readonly width: number; readonly height: number } | null;
}

/** The screen's shape, width over height: the spec's, turned round when the photo's screen is clearly the other way. */
export function fitRatio(q: [XY, XY, XY, XY], screen: Scene['screen'], several: boolean): number {
  const r = quadRatio(q);
  if (!screen) return r;
  const s = screen.width / screen.height;
  if (several) return s;
  return (s > 1.15 && r < 0.87) || (s < 0.87 && r > 1.15) ? 1 / s : s;
}

/** Draws the scene at W × H, the whole ad on the screen (or filling it). With no artwork, the screen is outlined instead. */
export function renderScene(ctx: CanvasRenderingContext2D, scene: Scene, art: Artwork | null, W: number, H: number, steps = 12, fit: Fit = 'fit') {
  ctx.drawImage(scene.photo, 0, 0, W, H);
  const several = Boolean(scene.layout && scene.layout.length > 1);
  const panels = scene.panels && scene.layout && scene.screen && scene.panels.length === scene.layout.length ? scene.panels : null;
  const shapes: { q: [XY, XY, XY, XY]; c: number }[] = panels ? [] : [{ q: toPx(scene.corners, W, H), c: scene.curve }];
  for (const q of scene.copies) shapes.push({ q: toPx(q, W, H), c: 0 });

  if (!art) {
    const outline = (q: [XY, XY, XY, XY], c: number) => {
      ctx.save();
      ctx.beginPath();
      screenOutline(q, c).forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.closePath();
      ctx.fillStyle = 'rgba(40,97,253,0.28)';
      ctx.fill();
      ctx.lineWidth = Math.max(1.5, W / 400);
      ctx.strokeStyle = '#2861FD';
      ctx.stroke();
      ctx.restore();
    };
    for (const p of panels ?? []) outline(toPx(p, W, H), 0);
    for (const s of shapes) outline(s.q, s.c);
    return;
  }

  if (panels && scene.layout && scene.screen) {
    const crops = panelArtworks(art, fit, scene.layout, scene.screen.width, scene.screen.height);
    panels.forEach((p, i) => crops[i] && drawArtwork(ctx, crops[i], toPx(p, W, H), crops[i].width / crops[i].height, 'fill', Math.max(4, steps / 2), 0));
  }
  for (const { q, c } of shapes) drawArtwork(ctx, art, q, fitRatio(q, scene.screen, several), fit, steps, c);
  if (scene.overlay) ctx.drawImage(scene.overlay, 0, 0, W, H);
}
