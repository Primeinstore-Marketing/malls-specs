'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { api, fileUrl } from '@/lib/api';
import { cornersFor, drawArtwork, guessQuad, keepMyCorners, layoutPanels, loadImage, panelArtworks, photoId, photoPath, quadRatio, screenOutline, setSharedCorners, sharedCornersFor } from '@/lib/mockup';
import type { Artwork, Fit, PanelRect, Quad } from '@/lib/mockup';
import { useOptionalAdminSession } from '@/components/auth/AdminSession';
import type { Catalogue } from '@data-model';
import { useLiveData } from '@/lib/liveData';
import { getMallForSpec } from '@/lib/malls';
import { detectNear, detectScreens } from '@/lib/screenDetect';
import type { Quad as PxQuad } from '@/lib/screenDetect';
import { AdMakerPanel, hasLastAd, refitLastAd } from './AdMakerPanel';
import { MockupToProposal } from './MockupToProposal';
import { masterFor, openingFit, removeMasterFor, saveMasterFromPsd, subscribeMasters } from '@/lib/mockupMaster';

/*
 * The mock-up studio: a brand's artwork on a screen in its real photo, in
 * perspective, to show a client what their campaign will look like. Opened
 * from any screen photo ("Mock up your brand" in the photo viewer).
 *
 * The artwork stays loaded for the visit, so a client can open screen after
 * screen and see it on each. Corners: see lib/mockup.ts. A screen with a
 * Photoshop master (lib/mockupMaster.ts) opens on the master instead: the
 * exact corners, with what stands in front of the screen drawn over the ad.
 */

/* ---------- The artwork, kept while the visitor goes from screen to screen ---------- */

export interface Loaded extends Artwork {
  readonly name: string;
  /** Set for an AI-made ad, so it can be downloaded on its own. */
  readonly blob?: Blob;
}
/** Per mall: an ad loaded for one mall's screens is never shown on another's. Kept for the visit only. */
const ARTWORK = new Map<string, Loaded>();
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => (listeners.add(fn), () => listeners.delete(fn));
export function setArtwork(mall: string, a: Loaded | null) {
  if (a) ARTWORK.set(mall, a);
  else ARTWORK.delete(mall);
  listeners.forEach((fn) => fn());
}
export const useArtwork = (mall: string) => useSyncExternalStore(subscribe, () => ARTWORK.get(mall) ?? null, () => null);

/** Whose artwork a screen uses: its mall's, else (a screen of no mall) its own. */
export function artworkKey(specId: string | null | undefined, src: string, catalogue: Catalogue): string {
  const mall = specId ? getMallForSpec(specId, catalogue) : null;
  return mall ? `mall:${mall.id}` : specId ? `spec:${specId}` : `photo:${photoId(src)}`;
}

/* ---------- Finding the screen ---------- */

const DETECT_MAX = 1024;

/** The photo's pixels, shrunk for detection, and a JPEG of it for the AI. */
function photoPixels(img: HTMLImageElement) {
  const k = Math.min(1, DETECT_MAX / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.round(img.naturalWidth * k);
  c.height = Math.round(img.naturalHeight * k);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, c.width, c.height);
  try {
    const data = ctx.getImageData(0, 0, c.width, c.height);
    return { px: { data: data.data, width: c.width, height: c.height }, jpeg: () => {
      const s = document.createElement('canvas');
      const kk = Math.min(1, 768 / Math.max(c.width, c.height));
      s.width = Math.round(c.width * kk);
      s.height = Math.round(c.height * kk);
      s.getContext('2d')?.drawImage(c, 0, 0, s.width, s.height);
      return s.toDataURL('image/jpeg', 0.8);
    } };
  } catch {
    // A photo from another site without permission to read its pixels.
    return null;
  }
}

const nextFrame = () => new Promise((r) => setTimeout(r, 30));

/**
 * The likeliest screens in the photo, as studio corners (0–1), best first.
 * With `ai`, the AI first says roughly where the screen is; the corners
 * always come from the photo's own edges.
 */
async function findScreens(img: HTMLImageElement, ratio: number | null, ai: boolean): Promise<{ quads: Quad[]; usedAi: boolean; sure: boolean }> {
  const p = photoPixels(img);
  if (!p) return { quads: [], usedAi: false, sure: false };
  let hint: PxQuad | null = null;
  let usedAi = false;
  if (ai) {
    try {
      const { box } = await api.aiFindScreen(p.jpeg());
      if (box) {
        const [l, t, r, b] = box.map((n, i) => (n / 100) * (i % 2 ? p.px.height : p.px.width));
        hint = [[l, t], [r, t], [r, b], [l, b]];
      }
      usedAi = true;
    } catch {
      // No AI (offline, allowance used up): the photo's edges alone.
    }
  }
  await nextFrame();
  const found = detectScreens(p.px, { ratio, hint, max: 3 });
  const quads = found.map((f) => f.quad.map(([x, y]) => [Math.min(1, Math.max(0, x / p.px.width)), Math.min(1, Math.max(0, y / p.px.height))]) as unknown as Quad);
  return { quads, usedAi, sure: (found[0]?.score ?? 0) >= 0.3 };
}

export async function readArtwork(file: File): Promise<Loaded> {
  if (!file.type.startsWith('image/')) throw new Error('Choose a picture: PNG, JPG or WebP. For a video, use a still from it.');
  const img = new Image();
  img.src = URL.createObjectURL(file);
  await img.decode();
  return { image: img, width: img.naturalWidth, height: img.naturalHeight, name: file.name };
}

/* ---------- The studio ---------- */

type XY = { x: number; y: number };
const toPx = (q: Quad, w: number, h: number, ox = 0, oy = 0) => q.map(([x, y]) => ({ x: ox + x * w, y: oy + y * h })) as [XY, XY, XY, XY];
const CORNER_NAMES = ['Top-left', 'Top-right', 'Bottom-right', 'Bottom-left'];

function inside(q: [XY, XY, XY, XY], p: XY): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4];
    const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    if (cross !== 0) {
      if (sign && Math.sign(cross) !== sign) return false;
      sign = Math.sign(cross);
    }
  }
  return true;
}

export function MockupStudio({
  src,
  title,
  screen: specScreen,
  specId = null,
  layout: specLayout = null,
  templateHref,
  onClose,
}: {
  /** Screens of several panels (from the spec's screen layout): each panel in the artwork's pixels. */
  layout?: readonly PanelRect[] | null;
  src: string;
  title: string;
  /** The screen in the photo, for mock-ups added to a proposal. */
  specId?: string | null;
  /** The screen's resolution, from its spec: sets the artwork's shape. */
  screen: { width: number; height: number } | null;
  /** Where to get the screen's template, for the "wrong shape" tip. */
  templateHref?: string | null;
  onClose: () => void;
}) {
  const admin = useOptionalAdminSession();
  const { catalogue } = useLiveData();
  const artKey = artworkKey(specId, src, catalogue);
  const mallName = specId ? getMallForSpec(specId, catalogue)?.name ?? null : null;
  const art = useArtwork(artKey);
  const [photo, setPhoto] = useState<HTMLImageElement | null>(null);
  const [failed, setFailed] = useState(false);
  const [quad, setQuad] = useState<Quad | null>(null);
  const [curve, setCurve] = useState(0);
  /** Panel by panel: each panel's corners (null: the whole screen as one). */
  const [panels, setPanels] = useState<readonly Quad[] | null>(null);
  const [sel, setSel] = useState(0);
  const [snapNote, setSnapNote] = useState<string | null>(null);
  const [from, setFrom] = useState<'mine' | 'shared' | 'guess' | 'found' | 'master' | null>(null);
  /** The screen's Photoshop master, if an admin uploaded one; on by default. */
  const master = useSyncExternalStore(subscribeMasters, () => masterFor(specId), () => null);
  const [useMaster, setUseMaster] = useState(true);
  const onMaster = Boolean(master && useMaster);
  const photoSrc = onMaster && master ? fileUrl(master.photo) : src;
  // A master can split the screen into segments of its own (a band round a corner): then they, and its size, rule.
  const segmented = onMaster && master?.layout && master.size ? master : null;
  const layout = segmented ? segmented.layout! : specLayout;
  const screen = segmented ? segmented.size! : specScreen;
  const multi = Boolean(layout && layout.length > 1 && screen);
  const [overlay, setOverlay] = useState<HTMLImageElement | null>(null);
  const [masterBusy, setMasterBusy] = useState<string | null>(null);
  const [masterNote, setMasterNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const psdInput = useRef<HTMLInputElement>(null);
  const [finding, setFinding] = useState<'idle' | 'busy'>('idle');
  const [found, setFound] = useState<{ quads: Quad[]; at: number; usedAi: boolean } | null>(null);
  const [making, setMaking] = useState(false);
  // The whole ad, never cropped, unless the visitor chooses to fill the screen.
  const [fit, setFit] = useState<Fit>('fit');
  const [glare, setGlare] = useState(true);
  const [artError, setArtError] = useState<string | null>(null);
  const [saving, setSaving] = useState<'idle' | 'busy' | 'saved' | 'failed'>('idle');
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState<{ kind: 'corner'; i: number } | { kind: 'move'; start: XY; startQuad: Quad } | null>(null);
  const [loupe, setLoupe] = useState<XY | null>(null);
  const [dropping, setDropping] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const lens = useRef<HTMLCanvasElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const screenRatio = screen ? screen.width / screen.height : null;

  /* Load the photo, then the corners to start from. */
  useEffect(() => {
    let live = true;
    setPhoto(null);
    setOverlay(null);
    setFailed(false);
    setFound(null);
    if (onMaster && master) {
      Promise.all([loadImage(photoSrc), master.overlay ? loadImage(fileUrl(master.overlay)) : Promise.resolve(null)])
        .then(([img, over]) => {
          if (!live) return;
          setPhoto(img);
          setOverlay(over);
          // Where something stands in front, keep the whole ad inside the opening it leaves.
          const opening = over && !master.panels ? openingFit(over, master.corners) : null;
          setQuad(opening?.corners ?? master.corners);
          setCurve(opening?.curve ?? 0);
          setPanels(master.panels && layout && master.panels.length === layout.length ? master.panels : null);
          setSel(0);
          setFrom('master');
        })
        .catch(() => live && setFailed(true));
      return () => {
        live = false;
      };
    }
    loadImage(src)
      .then((img) => {
        if (!live) return;
        setPhoto(img);
        const start = cornersFor(src);
        if (start.placement) {
          setQuad(start.placement.corners);
          setCurve(start.placement.curve);
          setPanels(start.placement.panels && layout && start.placement.panels.length === layout.length ? start.placement.panels : null);
          setFrom(start.from);
        } else {
          setPanels(null);
          setCurve(0);
          setQuad(guessQuad(img.naturalWidth, img.naturalHeight, screenRatio));
          setFrom('guess');
          // A screen of several panels isn't one rectangle: the user places it, then snaps the panels.
          if (layout && layout.length > 1) return;
          // No corners yet: look for the screen straight away, from the photo alone (quick, no AI).
          setFinding('busy');
          void nextFrame()
            .then(() => findScreens(img, screenRatio, false))
            .then((r) => {
              if (!live) return;
              if (r.quads.length && r.sure) {
                setQuad(r.quads[0]);
                setFrom('found');
                setFound({ quads: r.quads, at: 0, usedAi: false });
              }
            })
            .finally(() => live && setFinding('idle'));
        }
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [src, photoSrc, onMaster, master, screenRatio, layout]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose]);

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /* Where the photo sits in the stage (contained, centred). */
  const view = useMemo(() => {
    if (!photo || !box.w || !box.h) return null;
    const k = Math.min(box.w / photo.naturalWidth, box.h / photo.naturalHeight);
    const w = photo.naturalWidth * k;
    const h = photo.naturalHeight * k;
    return { x: (box.w - w) / 2, y: (box.h - h) / 2, w, h };
  }, [photo, box]);

  /*
   * The screen's size the way it stands in the photo. Some specs give the size
   * the other way round (1920 × 1080 for a portrait screen); when the photo's
   * screen is clearly the other shape, the size is turned to match, so the ad
   * isn't squashed onto it.
   */
  const fitScreen = useMemo(() => {
    if (!screen || !quad || !photo || (layout && layout.length > 1)) return screen;
    const r = quadRatio(toPx(quad, photo.naturalWidth, photo.naturalHeight));
    const s = screen.width / screen.height;
    const turned = (s > 1.15 && r < 0.87) || (s < 0.87 && r > 1.15);
    return turned ? { width: screen.height, height: screen.width } : screen;
  }, [screen, quad, photo, layout]);
  const fitRatio = fitScreen ? fitScreen.width / fitScreen.height : null;

  const ratioOf = useCallback((q: [XY, XY, XY, XY]) => fitRatio ?? quadRatio(q), [fitRatio]);

  /* The artwork cut into the screen's panels, for panel by panel. */
  const crops = useMemo(
    () => (art && panels && layout && screen && panels.length === layout.length ? panelArtworks(art, fit, layout, screen.width, screen.height) : null),
    [art, fit, panels, layout, screen],
  );

  /** Draws the artwork on the screen (whole, or panel by panel) over the photo already on `ctx`, at W × H. */
  const paint = useCallback(
    (ctx: CanvasRenderingContext2D, img: HTMLImageElement, W: number, H: number, steps: number) => {
      if (!quad || !art) return;
      const shapes = panels && crops ? panels.map((p, i) => ({ q: toPx(p, W, H), c: 0, crop: crops[i] })) : [{ q: toPx(quad, W, H), c: curve, crop: null as Artwork | null }];
      // A master's other screens show the same ad (both sides of a pillar).
      if (onMaster && master?.copies) shapes.push(...master.copies.map((q) => ({ q: toPx(q, W, H), c: 0, crop: null as Artwork | null })));
      for (const { q, c, crop } of shapes) {
        if (crop) drawArtwork(ctx, crop, q, crop.width / crop.height, 'fill', Math.max(6, Math.round(steps / 2)), 0);
        else drawArtwork(ctx, art, q, ratioOf(q), fit, steps, c);
        // A master brings its own glare, over the ad.
        if (glare && !onMaster) {
          ctx.save();
          ctx.beginPath();
          screenOutline(q, c).forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
          ctx.closePath();
          ctx.clip();
          // A soft sheen from the top corner: light on glass, not the photo's old ad.
          const xs = q.map((p) => p.x), ys = q.map((p) => p.y);
          const x0 = Math.min(...xs), y0 = Math.min(...ys), x1 = Math.max(...xs), y1 = Math.max(...ys);
          const g = ctx.createLinearGradient(x0, y0, x1, y1);
          g.addColorStop(0, 'rgba(255,255,255,0.22)');
          g.addColorStop(0.42, 'rgba(255,255,255,0.06)');
          g.addColorStop(0.43, 'rgba(255,255,255,0)');
          g.addColorStop(1, 'rgba(255,255,255,0)');
          ctx.fillStyle = g;
          ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
          ctx.restore();
        }
      }
      // What stands in front of the screen, from the master: people, railings, glare.
      if (onMaster && overlay) ctx.drawImage(overlay, 0, 0, W, H);
    },
    [quad, art, panels, crops, curve, fit, glare, onMaster, master, overlay],
  );

  /* Draw the preview: the photo, the artwork on the screen, and the outlines while there's no artwork, a corner is moving, or panels are being placed. */
  useEffect(() => {
    const c = canvas.current;
    if (!c || !photo || !view || !quad) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(view.w * dpr);
    c.height = Math.round(view.h * dpr);
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.drawImage(photo, 0, 0, view.w, view.h);
    paint(ctx, photo, view.w, view.h, drag ? 10 : 18);
    const outline = (q: [XY, XY, XY, XY], c0: number, strong: boolean, fill: boolean) => {
      ctx.save();
      ctx.beginPath();
      screenOutline(q, c0).forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.closePath();
      if (fill) {
        ctx.fillStyle = strong ? 'rgba(40,97,253,0.3)' : 'rgba(40,97,253,0.16)';
        ctx.fill();
      }
      ctx.setLineDash(strong ? [] : [6, 4]);
      ctx.lineWidth = strong ? 2 : 1.5;
      ctx.strokeStyle = strong ? '#2861FD' : '#fff';
      ctx.stroke();
      ctx.restore();
    };
    // On a master the panels are exact: no outlines over the ad.
    if (panels && layout && !(onMaster && art)) {
      panels.forEach((p, i) => {
        const q = toPx(p, view.w, view.h);
        if (!art || drag || i === sel) outline(q, 0, i === sel, !art);
        // The panel's name, so it's clear which part of the artwork goes where.
        const cx = (q[0].x + q[1].x + q[2].x + q[3].x) / 4;
        const cy = (q[0].y + q[1].y + q[2].y + q[3].y) / 4;
        if (!art || i === sel) {
          const label = layout[i]?.label.split(' ·')[0] ?? `P${i + 1}`;
          ctx.font = '600 12px system-ui, sans-serif';
          const tw = ctx.measureText(label).width + 12;
          ctx.fillStyle = i === sel ? '#2861FD' : 'rgba(6,12,28,0.75)';
          ctx.fillRect(cx - tw / 2, cy - 10, tw, 20);
          ctx.fillStyle = '#fff';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(label, cx, cy);
        }
      });
    } else if (!art || drag) {
      outline(toPx(quad, view.w, view.h), curve, false, !art);
    }
    if (!art && onMaster && master?.copies) master.copies.forEach((q) => outline(toPx(q, view.w, view.h), 0, false, true));
  }, [photo, view, quad, curve, art, drag, panels, sel, layout, paint, onMaster, master]);

  /* The magnifier while a corner is dragged: the photo, 3× around the corner. */
  useEffect(() => {
    const l = lens.current;
    if (!l || !photo || !view || !loupe) return;
    const size = 132;
    const dpr = window.devicePixelRatio || 1;
    l.width = size * dpr;
    l.height = size * dpr;
    const ctx = l.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const zoom = 3;
    const px = (loupe.x / view.w) * photo.naturalWidth;
    const py = (loupe.y / view.h) * photo.naturalHeight;
    const span = (size / zoom) * (photo.naturalWidth / view.w);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(photo, px - span / 2, py - span / 2, span, span, 0, 0, size, size);
    ctx.strokeStyle = '#2861FD';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(size / 2, 0);
    ctx.lineTo(size / 2, size);
    ctx.moveTo(0, size / 2);
    ctx.lineTo(size, size / 2);
    ctx.stroke();
  }, [loupe, photo, view]);

  /* Dragging */
  const pointIn = (e: { clientX: number; clientY: number }): XY | null => {
    const el = canvas.current;
    if (!el || !view) return null;
    const r = el.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const clamp = (n: number) => Math.min(1, Math.max(0, n));
  /** The corners being moved: the selected panel's, or the whole screen's. */
  const activeQuad: Quad | null = panels ? panels[sel] ?? null : quad;
  const changed = (q: Quad) => {
    if (panels) setPanels(panels.map((p, i) => (i === sel ? q : p)));
    else setQuad(q);
    setFrom('mine');
    setSaving('idle');
  };
  const keep = (next: { quad?: Quad; panels?: readonly Quad[] | null; curve?: number } = {}) => {
    const q = next.quad ?? quad;
    if (q) keepMyCorners(src, { corners: q, curve: next.curve ?? curve, panels: next.panels !== undefined ? next.panels : panels });
  };
  const onCornerDown = (i: number) => (e: ReactPointerEvent) => {
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDrag({ kind: 'corner', i });
    const p = pointIn(e);
    if (p) setLoupe(p);
  };
  const onStageDown = (e: ReactPointerEvent) => {
    if (!quad || !view || onMaster) return;
    const p = pointIn(e);
    if (!p) return;
    let target = activeQuad;
    if (panels) {
      // Click a panel to pick it (the picked one first, where panels overlap).
      const hit = inside(toPx(panels[sel], view.w, view.h), p) ? sel : panels.findIndex((q) => inside(toPx(q, view.w, view.h), p));
      if (hit < 0) return;
      setSel(hit);
      target = panels[hit];
    } else if (!inside(toPx(quad, view.w, view.h), p)) return;
    if (!target) return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDrag({ kind: 'move', start: p, startQuad: target });
  };
  const onMove = (e: ReactPointerEvent) => {
    if (!drag || !activeQuad || !view) return;
    const p = pointIn(e);
    if (!p) return;
    if (drag.kind === 'corner') {
      const next = activeQuad.map((c, k) => (k === drag.i ? [clamp(p.x / view.w), clamp(p.y / view.h)] : c)) as unknown as Quad;
      changed(next);
      setLoupe({ x: clamp(p.x / view.w) * view.w, y: clamp(p.y / view.h) * view.h });
    } else {
      const dx = (p.x - drag.start.x) / view.w;
      const dy = (p.y - drag.start.y) / view.h;
      changed(drag.startQuad.map(([x, y]) => [x + dx, y + dy]) as unknown as Quad);
    }
  };
  const onUp = () => {
    if (drag) keep();
    setDrag(null);
    setLoupe(null);
  };
  const onCornerKey = (i: number) => (e: ReactKeyboardEvent) => {
    if (!activeQuad || !view) return;
    const step = (e.shiftKey ? 10 : 1);
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (!d) return;
    e.preventDefault();
    const next = activeQuad.map((c, k) => (k === i ? [clamp(c[0] + d[0] / view.w), clamp(c[1] + d[1] / view.h)] : c)) as unknown as Quad;
    changed(next);
    if (panels) keep({ panels: panels.map((p, k) => (k === sel ? next : p)) });
    else keep({ quad: next });
  };

  /* Artwork in */
  const takeFile = async (file: File | undefined) => {
    if (!file) return;
    setArtError(null);
    try {
      setArtwork(artKey, await readArtwork(file));
    } catch (err) {
      setArtError(err instanceof Error && err.message.startsWith('Choose') ? err.message : 'That picture couldn’t be opened. Try a PNG or JPG.');
    }
  };

  /* Mock-up out: the full-size photo (at most 2400 px), the artwork drawn finely, as a JPEG. */
  const render = async (): Promise<{ blob: Blob; width: number; height: number }> => {
    if (!photo || !quad || !art) throw new Error('nothing to render');
    const k = Math.min(1, 2400 / Math.max(photo.naturalWidth, photo.naturalHeight));
    const out = document.createElement('canvas');
    out.width = Math.round(photo.naturalWidth * k);
    out.height = Math.round(photo.naturalHeight * k);
    const ctx = out.getContext('2d');
    if (!ctx) throw new Error('no canvas');
    ctx.drawImage(photo, 0, 0, out.width, out.height);
    paint(ctx, photo, out.width, out.height, 36);
    const blob = await new Promise<Blob | null>((res) => out.toBlob(res, 'image/jpeg', 0.9));
    if (!blob) throw new Error('no image');
    return { blob, width: out.width, height: out.height };
  };

  const download = async () => {
    if (!photo || !quad || !art) return;
    setBusy(true);
    try {
      const { blob } = await render();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${title.replace(/[\\/:*?"<>|]+/g, '').trim() || 'Screen'} – mock-up.jpg`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    } catch {
      setArtError('The mock-up couldn’t be saved from this photo. Try again, or take a screenshot of the preview.');
    } finally {
      setBusy(false);
    }
  };

  /** Each panel laid out inside the whole screen's corners, as the spec places it. */
  const relay = (outer: Quad): Quad[] | null => (layout && screen ? layoutPanels(outer, layout, screen.width, screen.height) : null);
  const panelMode = (on: boolean) => {
    if (!quad) return;
    const next = on ? relay(quad) : null;
    setPanels(next);
    setSel(0);
    setFrom('mine');
    setSaving('idle');
    keep({ panels: next });
  };

  /** Each panel snapped to the edges in the photo near where it's laid out now. */
  const snapPanels = async () => {
    if (!photo || !panels || !layout) return;
    setFinding('busy');
    await nextFrame();
    try {
      const p = photoPixels(photo);
      if (!p) return;
      const W = p.px.width, H = p.px.height;
      let moved = 0;
      const next = panels.map((q, i) => {
        const r = layout[i] ? layout[i].width / layout[i].height : null;
        const hit = detectNear(p.px, q.map(([x, y]) => [x * W, y * H]) as unknown as PxQuad, r);
        if (!hit) return q;
        moved += 1;
        return hit.quad.map(([x, y]) => [Math.min(1, Math.max(0, x / W)), Math.min(1, Math.max(0, y / H))]) as unknown as Quad;
      });
      setPanels(next);
      setFrom('mine');
      setSaving('idle');
      keep({ panels: next });
      setSnapNote(moved ? `Snapped ${moved} of ${next.length} panels to the photo. Check each one; drag any that are off.` : 'No panel edges stood out near the panels. Drag them into place.');
    } finally {
      setFinding('idle');
    }
  };

  const findScreen = async () => {
    if (!photo) return;
    setFinding('busy');
    try {
      const r = await findScreens(photo, screenRatio, Boolean(admin?.isSignedIn));
      if (r.quads.length) {
        const nextPanels = panels ? relay(r.quads[0]) : null;
        setQuad(r.quads[0]);
        setPanels(nextPanels);
        setCurve(0);
        setFrom('found');
        setSaving('idle');
        setFound({ quads: r.quads, at: 0, usedAi: r.usedAi });
        keep({ quad: r.quads[0], curve: 0, panels: nextPanels });
      } else {
        setFound({ quads: [], at: 0, usedAi: r.usedAi });
      }
    } finally {
      setFinding('idle');
    }
  };
  const tryAnother = () => {
    if (!found || found.quads.length < 2) return;
    const at = (found.at + 1) % found.quads.length;
    const nextPanels = panels ? relay(found.quads[at]) : null;
    setFound({ ...found, at });
    setQuad(found.quads[at]);
    setPanels(nextPanels);
    setFrom('found');
    keep({ quad: found.quads[at], panels: nextPanels });
  };

  const saveForEveryone = async () => {
    if (!quad) return;
    setSaving('busy');
    try {
      await api.putContent(`mockup:${photoId(src)}`, { src: photoPath(src), corners: quad, curve, ...(panels ? { panels } : {}) });
      setSharedCorners(src, { corners: quad, curve, panels });
      keepMyCorners(src, null);
      setFrom('shared');
      setSaving('saved');
    } catch {
      setSaving('failed');
    }
  };
  const reset = () => {
    if (!photo) return;
    keepMyCorners(src, null);
    const shared = sharedCornersFor(src);
    setQuad(shared?.corners ?? guessQuad(photo.naturalWidth, photo.naturalHeight, screenRatio));
    setCurve(shared?.curve ?? 0);
    setPanels(shared?.panels && layout && shared.panels.length === layout.length ? shared.panels : null);
    setSel(0);
    setFrom(shared ? 'shared' : 'guess');
    setSaving('idle');
    setFound(null);
  };
  /* The screen's Photoshop master (admins) */
  const uploadPsd = async (file: File | undefined) => {
    if (!file || !specId) return;
    setMasterNote(null);
    setConfirmRemove(false);
    try {
      const { summary } = await saveMasterFromPsd(specId, file, specLayout?.length ?? 0, (step) =>
        setMasterBusy(step === 'reading' ? 'Reading the PSD…' : 'Saving it for everyone…'),
        specScreen,
      );
      setUseMaster(true);
      setMasterNote({ ok: true, text: `Saved for everyone: ${summary}` });
    } catch (err) {
      setMasterNote({ ok: false, text: err instanceof Error ? err.message : 'The master couldn’t be saved.' });
    } finally {
      setMasterBusy(null);
      if (psdInput.current) psdInput.current.value = '';
    }
  };
  const removeMaster = async () => {
    if (!specId || !master) return;
    setMasterBusy('Removing…');
    setMasterNote(null);
    try {
      await removeMasterFor(specId);
      setMasterNote({ ok: true, text: 'The master is removed. The studio is back on the photo.' });
    } catch (err) {
      setMasterNote({ ok: false, text: err instanceof Error ? err.message : 'The master couldn’t be removed.' });
    } finally {
      setMasterBusy(null);
      setConfirmRemove(false);
    }
  };

  const adSize = fitScreen ?? { width: 1920, height: 1080 };
  const refit = async () => {
    const ad = await refitLastAd(artKey, adSize.width, adSize.height);
    if (ad) setArtwork(artKey, { image: ad.image, width: ad.image.naturalWidth, height: ad.image.naturalHeight, name: ad.name, blob: ad.blob });
  };

  const artRatio = art ? art.width / art.height : null;
  const mismatch = art && fitScreen && artRatio && fitRatio ? Math.abs(artRatio - fitRatio) / fitRatio > 0.04 : false;
  const shape = (r: number) => (r > 1.05 ? 'landscape' : r < 0.95 ? 'portrait' : 'square');
  const btn = 'inline-flex h-10 items-center justify-center rounded-full px-4 text-body-sm font-semibold';

  return createPortal(
    <div className="fixed inset-0 z-modal flex bg-[rgba(6,12,28,0.88)] p-0 sm:p-4" role="dialog" aria-modal="true" aria-label={`Mock-up studio: ${title}`}>
      <div className="flex min-h-0 w-full flex-col overflow-hidden bg-bg shadow-3 sm:rounded-3xl lg:flex-row">
        {/* Stage */}
        <div
          className={`relative min-h-[45vh] flex-1 bg-[#0b1020] ${dropping ? 'ring-4 ring-inset ring-accent' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDropping(true);
          }}
          onDragLeave={() => setDropping(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDropping(false);
            void takeFile(e.dataTransfer.files[0]);
          }}
        >
          <div ref={stage} className="absolute inset-3 sm:inset-6">
            {failed ? (
              <p className="flex h-full items-center justify-center text-body-md text-white/80">This photo couldn’t be loaded for a mock-up.</p>
            ) : !photo || !view || !quad ? (
              <p className="flex h-full items-center justify-center text-body-md text-white/70">Loading the photo…</p>
            ) : (
              <div className="absolute" style={{ left: view.x, top: view.y, width: view.w, height: view.h }}>
                <canvas
                  ref={canvas}
                  className={`h-full w-full touch-none ${onMaster ? '' : drag?.kind === 'move' ? 'cursor-grabbing' : 'cursor-grab'}`}
                  style={{ width: view.w, height: view.h }}
                  onPointerDown={onStageDown}
                  onPointerMove={onMove}
                  onPointerUp={onUp}
                  onPointerCancel={onUp}
                  aria-label="The photo with your artwork on the screen. Drag inside the screen to move it."
                />
                {!onMaster && activeQuad && toPx(activeQuad, view.w, view.h).map((p, i) => (
                  <button
                    key={i}
                    type="button"
                    aria-label={`${CORNER_NAMES[i]} corner of ${panels && layout ? layout[sel]?.label ?? 'the panel' : 'the screen'}. Use the arrow keys to move it.`}
                    onPointerDown={onCornerDown(i)}
                    onPointerMove={onMove}
                    onPointerUp={onUp}
                    onPointerCancel={onUp}
                    onKeyDown={onCornerKey(i)}
                    className="absolute flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 touch-none items-center justify-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
                    style={{ left: p.x, top: p.y, cursor: 'crosshair' }}
                  >
                    <span className="h-3.5 w-3.5 rounded-full border-2 border-white bg-accent shadow-[0_0_0_2px_rgba(6,12,28,0.6)]" />
                  </button>
                ))}
                {loupe ? (
                  <canvas
                    ref={lens}
                    aria-hidden="true"
                    className="pointer-events-none absolute h-[132px] w-[132px] rounded-full border-2 border-white shadow-3"
                    style={{ left: Math.min(view.w - 140, Math.max(8, loupe.x + 24)), top: Math.max(8, loupe.y - 156) }}
                  />
                ) : null}
              </div>
            )}
          </div>
          <button type="button" onClick={onClose} aria-label="Close the mock-up studio" className="absolute right-3 top-3 z-[1] flex h-10 w-10 items-center justify-center rounded-full bg-[rgba(6,12,28,0.75)] text-body-lg text-white hover:bg-[rgba(6,12,28,0.95)]">
            ✕
          </button>
        </div>

        {/* Panel */}
        <aside className="flex max-h-[55vh] w-full shrink-0 flex-col gap-5 overflow-y-auto border-t border-border p-5 lg:max-h-none lg:w-[340px] lg:border-l lg:border-t-0">
          <div>
            <span className="text-label-md font-semibold uppercase text-accent">Mock-up studio</span>
            <h2 className="text-body-lg font-semibold text-fg">{title}</h2>
            {fitScreen ? <p className="text-body-sm text-fg-muted">Screen: {fitScreen.width} × {fitScreen.height} px, {shape(fitScreen.width / fitScreen.height)}</p> : null}
          </div>

          <section className="flex flex-col gap-2" aria-labelledby="mk-art">
            <h3 id="mk-art" className="text-body-sm font-semibold text-fg">1. Your artwork</h3>
            <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="sr-only" onChange={(e) => void takeFile(e.target.files?.[0] ?? undefined)} />
            {art ? (
              <div className="flex items-center gap-3 rounded-xl border border-border p-2.5">
                {/* eslint-disable-next-line @next/next/no-img-element -- the visitor's own file */}
                <img src={(art.image as HTMLImageElement).src} alt="" className="h-12 w-16 shrink-0 rounded object-cover" />
                <span className="flex min-w-0 flex-col">
                  <span className="truncate text-body-sm font-semibold text-fg">{art.name}</span>
                  <span className="text-[12px] text-fg-muted">{art.width} × {art.height} px</span>
                </span>
                <span className="ml-auto flex shrink-0 flex-col items-end gap-1">
                  <button type="button" onClick={() => fileInput.current?.click()} className="text-body-sm font-semibold text-accent hover:underline">Change</button>
                  <button
                    type="button"
                    onClick={() => {
                      setArtwork(artKey, null);
                      setArtError(null);
                      setMaking(false);
                      if (fileInput.current) fileInput.current.value = '';
                    }}
                    className="text-body-sm font-semibold text-danger-fg hover:underline"
                    aria-label={`Remove ${art.name}`}
                  >
                    Remove
                  </button>
                </span>
              </div>
            ) : (
              <button type="button" onClick={() => fileInput.current?.click()} className="flex flex-col items-center gap-1 rounded-xl border-2 border-dashed border-border-strong px-4 py-5 text-center hover:border-accent">
                <span className="text-body-sm font-semibold text-fg">Choose a picture of your ad</span>
                <span className="text-[12px] text-fg-muted">Or drop it on the photo. PNG, JPG or WebP.</span>
              </button>
            )}
            {admin?.isSignedIn ? (
              making ? (
                <AdMakerPanel mall={artKey} size={adSize} onClose={() => setMaking(false)} onMade={(ad) => setArtwork(artKey, { image: ad.image, width: ad.image.naturalWidth, height: ad.image.naturalHeight, name: ad.name, blob: ad.blob })} />
              ) : (
                <button type="button" onClick={() => setMaking(true)} className={`${btn} border border-accent text-accent hover:bg-accent hover:text-fg-on-accent`}>
                  ✦ {art?.blob ? 'Edit the AI ad' : 'Create an ad with AI'}
                </button>
              )
            ) : null}
            {art?.blob ? (
              <button
                type="button"
                onClick={() => {
                  const a = document.createElement('a');
                  a.href = URL.createObjectURL(art.blob!);
                  a.download = art.name;
                  a.click();
                  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
                }}
                className="self-start text-[12.5px] font-semibold text-accent hover:underline"
              >
                Download the ad on its own
              </button>
            ) : null}
            {artError ? <p role="alert" className="text-body-sm text-danger-fg">{artError}</p> : null}
            {mismatch && art?.blob && hasLastAd(artKey) ? (
              <button type="button" onClick={() => void refit()} className={`${btn} border border-border-strong text-fg hover:border-fg`}>Fit the AI ad to this screen’s shape</button>
            ) : null}
            {mismatch && art && fitScreen && !art.blob ? (
              <p className="rounded-xl bg-warning-bg px-3 py-2 text-[12.5px] text-warning-fg">
                Your artwork is {shape(art.width / art.height)} ({art.width} × {art.height}); this screen is {shape(fitScreen.width / fitScreen.height)} ({fitScreen.width} × {fitScreen.height}). It’s {fit === 'fill' ? 'cropped' : 'shown with black bars'} here. For the campaign, supply it at the screen’s size{templateHref ? <>: <a href={templateHref} className="font-semibold underline">get the template</a></> : ''}.
              </p>
            ) : null}
            {art ? <p className="text-[12px] text-fg-subtle">{mallName ? `Your artwork stays loaded for ${mallName}’s other screens; another mall starts with its own.` : 'Your artwork stays loaded for this screen.'} Remove it to start again.</p> : null}
          </section>

          <section className="flex flex-col gap-2" aria-labelledby="mk-corners">
            <h3 id="mk-corners" className="text-body-sm font-semibold text-fg">2. The screen’s corners</h3>
            {onMaster && master ? (
              <div className="flex flex-col gap-2 rounded-xl bg-success-bg px-3 py-2.5">
                <span className="text-[12.5px] text-success-fg">
                  <strong>Exact fit</strong> from this screen’s Photoshop master{master.panels ? `, panel by panel (${master.panels.length})` : master.copies ? ` (${master.copies.length + 1} screens)` : ''}. Anything in front of the screen stays in front of your ad.
                </span>
                <button type="button" onClick={() => setUseMaster(false)} className="self-start text-[12.5px] font-semibold text-accent hover:underline">
                  Place it on the photo by hand instead
                </button>
              </div>
            ) : (
            <>
            {master ? (
              <button type="button" onClick={() => setUseMaster(true)} className={`${btn} border border-accent text-accent hover:bg-accent hover:text-fg-on-accent`}>
                Use the screen’s Photoshop master (exact fit)
              </button>
            ) : null}
            <p className="text-[12.5px] text-fg-muted">
              {finding === 'busy'
                ? 'Looking for the screen…'
                : from === 'found'
                  ? `Found ${found?.usedAi ? 'with AI' : 'automatically'}. Check the corners sit on the screen’s edges; drag any that are off.`
                  : from === 'shared'
                ? 'Set by Primedia for this photo. Drag a corner if it needs adjusting.'
                : from === 'mine'
                  ? 'Your corners, kept in this browser.'
                  : 'Drag the four dots onto the corners of the screen. A magnifier helps you place them; drag inside to move the whole screen.'}
            </p>
            {multi && layout ? (
              <div className="flex flex-col gap-2 rounded-xl bg-bg-subtle p-3">
                <span className="text-[12.5px] text-fg-muted">This screen has {layout.length} panels. Place the whole screen first, then fit each panel where it hangs.</span>
                <div className="flex rounded-full bg-bg p-1" role="group" aria-label="Place">
                  {([false, true] as const).map((on) => (
                    <button key={String(on)} type="button" aria-pressed={Boolean(panels) === on} onClick={() => panelMode(on)} className={`h-8 flex-1 rounded-full text-body-sm font-semibold ${Boolean(panels) === on ? 'bg-accent text-fg-on-accent' : 'text-fg-muted'}`}>
                      {on ? 'Panel by panel' : 'Whole screen'}
                    </button>
                  ))}
                </div>
                {panels ? (
                  <>
                    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Panel">
                      {layout.map((p, i) => (
                        <button key={i} type="button" aria-pressed={sel === i} onClick={() => setSel(i)} className={`h-8 rounded-full px-3 text-[12.5px] font-semibold ${sel === i ? 'bg-accent text-fg-on-accent' : 'border border-border-strong bg-bg text-fg'}`}>
                          {p.label.split(' ·')[0]}
                        </button>
                      ))}
                    </div>
                    <span className="text-[12px] text-fg-subtle">Click a panel (or pick it above), drag its four dots onto its corners, or drag inside it to move it.</span>
                    <button type="button" onClick={() => void snapPanels()} disabled={finding === 'busy'} className={`${btn} border border-accent text-accent hover:bg-accent hover:text-fg-on-accent disabled:opacity-50`}>
                      {finding === 'busy' ? 'Snapping…' : '✦ Snap each panel to the photo'}
                    </button>
                    {snapNote ? <span className="text-[12px] text-fg-muted" role="status">{snapNote}</span> : null}
                    <button type="button" onClick={() => { setSnapNote(null); panelMode(true); }} className="self-start text-[12.5px] font-semibold text-accent hover:underline">Lay the panels out again from the whole screen</button>
                  </>
                ) : null}
              </div>
            ) : null}
            {panels ? null : (
            <label className="flex flex-col gap-1 text-body-sm text-fg">
              <span className="flex justify-between">
                <span>Curved screen</span>
                <span className="text-fg-muted">{curve === 0 ? 'Flat' : `${Math.round(Math.abs(curve) * 100)}% ${curve > 0 ? '⌣' : '⌢'}`}</span>
              </span>
              <input
                type="range"
                min={-100}
                max={100}
                step={1}
                value={Math.round(curve * 100)}
                onChange={(e) => {
                  const c = Number(e.target.value) / 100;
                  setCurve(c);
                  setFrom('mine');
                  setSaving('idle');
                  keep({ curve: c });
                }}
                onDoubleClick={() => setCurve(0)}
                className="accent-[var(--color-accent)]"
                aria-describedby="mk-curve-help"
              />
              <span id="mk-curve-help" className="text-[12px] text-fg-subtle">For round screens: bends the artwork to follow the curve. Double-click for flat.</span>
            </label>
            )}
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => void findScreen()} disabled={!photo || finding === 'busy'} className={`${btn} bg-accent text-fg-on-accent hover:bg-accent-hover disabled:opacity-50`}>
                {finding === 'busy' ? 'Looking…' : '✦ Find the screen'}
              </button>
              {found && found.quads.length > 1 && from === 'found' ? (
                <button type="button" onClick={tryAnother} className={`${btn} border border-border-strong text-fg hover:border-fg`}>
                  Not this one? Try another ({found.at + 1}/{found.quads.length})
                </button>
              ) : null}
              {found && !found.quads.length ? <p className="w-full text-[12.5px] text-warning-fg">No screen stood out in this photo. Drag the four dots onto its corners.</p> : null}
              <button type="button" onClick={reset} className={`${btn} border border-border-strong text-fg hover:border-fg`}>Reset</button>
              {admin?.isAdmin ? (
                <button type="button" onClick={() => void saveForEveryone()} disabled={saving === 'busy' || from === 'shared'} className={`${btn} border border-border-strong text-fg hover:border-fg disabled:opacity-50`}>
                  {saving === 'busy' ? 'Saving…' : saving === 'saved' ? 'Saved for everyone ✓' : 'Save corners for everyone'}
                </button>
              ) : null}
            </div>
            {saving === 'failed' ? <p role="alert" className="text-body-sm text-danger-fg">The corners couldn’t be saved. Check you’re signed in as an admin.</p> : null}
            </>
            )}
            {admin?.isAdmin && specId ? (
              <div className="flex flex-col gap-2 border-t border-border pt-3">
                <input ref={psdInput} type="file" accept=".psd,image/vnd.adobe.photoshop,application/x-photoshop" className="sr-only" onChange={(e) => void uploadPsd(e.target.files?.[0] ?? undefined)} />
                <span className="text-[12.5px] text-fg-muted">
                  For an exact fit every time, upload this screen’s Photoshop master: the photo, with the screen as a smart object named “Screen”{layout && layout.length > 1 ? ` (here “Screen P1” to “Screen P${layout.length}”, one per panel)` : ''}. Layers above it are kept in front of the ad.
                </span>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => psdInput.current?.click()} disabled={Boolean(masterBusy)} className={`${btn} border border-border-strong text-fg hover:border-fg disabled:opacity-50`}>
                    {masterBusy ?? (master ? 'Replace the PSD master' : 'Upload a PSD master')}
                  </button>
                  {master && !masterBusy ? (
                    confirmRemove ? (
                      <>
                        <button type="button" onClick={() => void removeMaster()} className={`${btn} bg-danger-fg text-bg hover:opacity-90`}>Remove it for everyone</button>
                        <button type="button" onClick={() => setConfirmRemove(false)} className={`${btn} border border-border-strong text-fg hover:border-fg`}>Keep it</button>
                      </>
                    ) : (
                      <button type="button" onClick={() => setConfirmRemove(true)} className={`${btn} text-danger-fg hover:underline`}>Remove the master</button>
                    )
                  ) : null}
                </div>
                {master ? <span className="text-[12px] text-fg-subtle">Current master: {master.file}</span> : null}
                {masterNote ? (
                  <p role={masterNote.ok ? 'status' : 'alert'} className={`text-[12.5px] ${masterNote.ok ? 'text-success-fg' : 'text-danger-fg'}`}>{masterNote.text}</p>
                ) : null}
              </div>
            ) : null}
          </section>

          <section className="flex flex-col gap-2" aria-labelledby="mk-look">
            <h3 id="mk-look" className="text-body-sm font-semibold text-fg">3. How it sits</h3>
            <div className="flex rounded-full bg-bg-subtle p-1" role="group" aria-label="Fit">
              {(['fit', 'fill'] as const).map((f) => (
                <button key={f} type="button" aria-pressed={fit === f} onClick={() => setFit(f)} className={`h-8 flex-1 rounded-full text-body-sm font-semibold ${fit === f ? 'bg-bg text-fg shadow-1' : 'text-fg-muted'}`}>
                  {f === 'fill' ? 'Fill the screen' : 'Show it all'}
                </button>
              ))}
            </div>
            {onMaster ? null : <label className="flex items-center gap-2 text-body-sm text-fg">
              <input type="checkbox" checked={glare} onChange={(e) => setGlare(e.target.checked)} className="h-4 w-4 accent-[var(--color-accent)]" />
              Screen glare, for a real-life look
            </label>}
          </section>

          <div className="mt-auto flex flex-col gap-2">
            <MockupToProposal render={render} title={title} specId={specId} disabled={!art || !photo || !quad} />
            <button type="button" onClick={() => void download()} disabled={!art || !photo || busy} className={`${btn} h-11 border border-border-strong text-fg hover:border-fg disabled:opacity-50`}>
              {busy ? 'Making the mock-up…' : 'Download mock-up'}
            </button>
            <p className="text-[12px] text-fg-subtle">A full-size JPEG, for presentations. Mock-ups are illustrative; the screen’s spec sheet has the exact sizes.</p>
          </div>
        </aside>
      </div>
    </div>,
    document.body,
  );
}
