'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { fileUrl } from '@/lib/api';
import { getAssets } from '@/lib/catalogue';
import { screenPhotos } from '@/lib/insights';
import { useLiveData } from '@/lib/liveData';
import { getMalls, getScreenSize } from '@/lib/malls';
import { cornersFor, loadImage } from '@/lib/mockup';
import type { PanelRect } from '@/lib/mockup';
import { masterFor, openingFit, subscribeMasters } from '@/lib/mockupMaster';
import { renderScene } from '@/lib/mockupRender';
import type { Scene } from '@/lib/mockupRender';
import { sheetHref } from '@/lib/portal/screens';
import { MockupStudio, readArtwork, setArtwork, useArtwork } from '@/components/ui/MockupStudio';
import type { Loaded } from '@/components/ui/MockupStudio';
import { Page, RequireSignIn } from './ui';

/**
 * Mock-ups in one step: choose the mall, drop the ad for it and see it on
 * all its screens whose placement is known (a Photoshop master, or corners
 * Primedia has saved). Each mall keeps its own ad.
 * A screen opens in the studio to download it or add it to a proposal.
 */

interface Item {
  readonly id: string;
  readonly mallId: string;
  readonly mall: string;
  readonly title: string;
  /** The photo the studio opens on. */
  readonly src: string;
  readonly exact: boolean;
  /** Where the screen is in the photo is known: the ad goes straight on. */
  readonly ready: boolean;
  readonly layout: readonly PanelRect[] | null;
  readonly screen: { width: number; height: number } | null;
  readonly template: string | null;
}

const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');

/* Photos are loaded once for the visit. */
const IMAGES = new Map<string, Promise<HTMLImageElement>>();
const image = (src: string) => {
  let p = IMAGES.get(src);
  if (!p) {
    p = loadImage(src);
    p.catch(() => IMAGES.delete(src));
    IMAGES.set(src, p);
  }
  return p;
};

async function sceneFor(item: Item): Promise<Scene | null> {
  const m = masterFor(item.id);
  if (m) {
    const [photo, overlay] = await Promise.all([image(fileUrl(m.photo)), m.overlay ? image(fileUrl(m.overlay)) : Promise.resolve(null)]);
    const opening = overlay && !m.panels ? openingFit(overlay, m.corners) : null;
    return { photo, overlay, corners: opening?.corners ?? m.corners, curve: opening?.curve ?? 0, panels: m.panels ?? null, copies: m.copies ?? [], layout: m.layout ?? item.layout, screen: m.size ?? item.screen };
  }
  const p = cornersFor(item.src).placement;
  if (!p) return null;
  return { photo: await image(item.src), overlay: null, corners: p.corners, curve: p.curve, panels: p.panels ?? null, copies: [], layout: item.layout, screen: item.screen };
}

/** One screen, with the ad on it: drawn when it scrolls into view. */
function Preview({ item, art }: { item: Item; art: Loaded | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [seen, setSeen] = useState(false);
  const [state, setState] = useState<'loading' | 'ok' | 'failed'>('loading');

  useEffect(() => {
    const c = canvas.current;
    if (!c || seen) return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setSeen(true), { rootMargin: '400px' });
    io.observe(c);
    return () => io.disconnect();
  }, [seen]);

  useEffect(() => {
    if (!seen) return;
    let gone = false;
    (async () => {
      try {
        const scene = item.ready ? await sceneFor(item) : null;
        const photo = scene?.photo ?? (await image(item.src));
        const c = canvas.current;
        if (gone || !c) return;
        const W = 720;
        const H = Math.round((W * photo.naturalHeight) / photo.naturalWidth);
        c.width = W;
        c.height = H;
        const ctx = c.getContext('2d');
        if (!ctx) return;
        if (scene) renderScene(ctx, scene, art, W, H);
        else ctx.drawImage(photo, 0, 0, W, H);
        setState('ok');
      } catch {
        if (!gone) setState('failed');
      }
    })();
    return () => {
      gone = true;
    };
  }, [seen, item, art]);

  return (
    <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#0b1020]">
      <canvas ref={canvas} className={`h-full w-full object-contain transition-opacity duration-fast ${state === 'ok' ? 'opacity-100' : 'opacity-0'}`} aria-hidden="true" />
      {state === 'loading' ? <div className="absolute inset-0 animate-pulse bg-white/5" /> : null}
      {state === 'failed' ? <p className="absolute inset-0 flex items-center justify-center text-body-sm text-white/70">Photo unavailable</p> : null}
    </div>
  );
}

function Maker() {
  const { catalogue } = useLiveData();
  // Masters saved or removed while the page is open.
  const [version, setVersion] = useState(0);
  useEffect(() => subscribeMasters(() => setVersion((n) => n + 1)), []);
  // One mall at a time: the ad dropped is for that mall's screens only.
  const [mallId, setMallId] = useState('');
  const artKey = `mall:${mallId}`;
  const art = useArtwork(artKey);
  const [open, setOpen] = useState<Item | null>(null);
  const [dropping, setDropping] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const items = useMemo(() => {
    const out: Item[] = [];
    for (const mall of getMalls(catalogue)) {
      for (const id of mall.specIds) {
        const spec = catalogue.specifications[id];
        if (!spec || spec.archivedAt) continue;
        const own = getAssets(spec.mediaIds, catalogue).find((a) => a.kind === 'image');
        const master = masterFor(id);
        const src = own ? fileUrl(own.storageKey) : screenPhotos(id)[0]?.src ?? (master ? fileUrl(master.photo) : null);
        if (!src) continue;
        const size = getScreenSize(spec);
        const files = getAssets([...spec.downloadIds, ...spec.attachmentIds], catalogue);
        const template = files.find((a) => /aftereffects/i.test(a.mimeType) || /\.aep$/i.test(a.filename));
        out.push({
          id,
          mallId: mall.id,
          mall: mall.name,
          title: spec.title,
          src,
          exact: Boolean(master),
          ready: Boolean(master || cornersFor(src).placement),
          layout: spec.screenLayout?.panels ?? null,
          screen: size ? { width: size.width, height: size.height } : null,
          template: template ? sheetHref(template) : null,
        });
      }
    }
    // Exact fits first, then those placed by Primedia, then the rest; by mall within each.
    const rank = (i: Item) => (i.exact ? 0 : i.ready ? 1 : 2);
    return out.sort((a, b) => rank(a) - rank(b) || a.mall.localeCompare(b.mall) || a.title.localeCompare(b.title));
  }, [catalogue, version]);

  const malls = useMemo(() => {
    const m = new Map<string, { id: string; name: string; ready: number; exact: number }>();
    for (const i of items) {
      const e = m.get(i.mallId) ?? { id: i.mallId, name: i.mall, ready: 0, exact: 0 };
      if (i.ready) e.ready++;
      if (i.exact) e.exact++;
      m.set(i.mallId, e);
    }
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [items]);
  const mall = malls.find((m) => m.id === mallId) ?? null;
  const shown = mall ? items.filter((i) => i.mallId === mall.id) : [];
  const ready = shown.filter((i) => i.ready);
  const byHand = shown.filter((i) => !i.ready);

  const take = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    try {
      setArtwork(artKey, await readArtwork(file));
    } catch (err) {
      setError(err instanceof Error && err.message.startsWith('Choose') ? err.message : 'That picture couldn’t be opened. Try a PNG or JPG.');
    } finally {
      if (input.current) input.current.value = '';
    }
  };

  const card = (i: Item) => (
    <li key={i.id}>
      <button
        type="button"
        onClick={() => setOpen(i)}
        className="group flex w-full flex-col overflow-hidden rounded-2xl border border-border bg-bg text-left transition-colors hover:border-accent focus-visible:border-accent"
      >
        <Preview item={i} art={i.ready ? art : null} />
        <span className="flex items-start gap-2 p-3">
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-body-sm font-semibold text-fg">{i.title}</span>
          </span>
          {i.exact ? <span className="inline-flex h-6 shrink-0 items-center rounded-full bg-success-bg px-2 text-[12px] font-semibold text-success-fg">Exact fit</span> : null}
        </span>
      </button>
    </li>
  );

  return (
    <Page>
      <header className="flex flex-col gap-2">
        <h1 className="text-display-lg text-fg">New mock-up</h1>
        <p className="max-w-prose text-body-lg text-fg-muted">Choose the mall, drop the client’s ad for it and see it on all its screens at once. Open one to download it or add it to a proposal.</p>
      </header>

      <label className="flex max-w-sm flex-col gap-1.5">
        <span className="text-label-md font-semibold uppercase text-fg-muted">Mall</span>
        <select
          value={mallId}
          onChange={(e) => {
            setMallId(e.target.value);
            setError(null);
          }}
          className="h-11 rounded-xl border border-border-strong bg-bg px-3 text-body-md text-fg outline-none focus:border-border-focus"
        >
          <option value="">Choose a mall…</option>
          {malls.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      </label>

      {!mall ? (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {malls.map((m) => (
            <li key={m.id}>
              <button
                type="button"
                onClick={() => setMallId(m.id)}
                className="flex w-full items-center justify-between gap-3 rounded-2xl border border-border bg-bg p-4 text-left transition-colors hover:border-accent"
              >
                <span className="flex min-w-0 flex-col">
                  <span className="truncate text-body-md font-semibold text-fg">{m.name}</span>
                  <span className="text-[12.5px] text-fg-muted">
                    {m.ready} {m.ready === 1 ? 'screen' : 'screens'} ready{m.exact ? ` · ${m.exact} exact fit` : ''}
                  </span>
                </span>
                <span aria-hidden="true" className="text-xl text-fg-muted">→</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <>
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="sr-only" onChange={(e) => void take(e.target.files?.[0])} />
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDropping(true);
        }}
        onDragLeave={() => setDropping(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDropping(false);
          void take(e.dataTransfer.files[0]);
        }}
        className={`flex flex-wrap items-center gap-4 rounded-3xl border-2 border-dashed p-5 transition-colors duration-fast ${dropping ? 'border-accent bg-accent-subtle' : art ? 'border-border bg-bg-subtle' : 'border-border-strong bg-bg-subtle'}`}
      >
        {art ? (
          <>
            {/* eslint-disable-next-line @next/next/no-img-element -- the visitor's own picture */}
            <img src={(art.image as HTMLImageElement).src} alt="" className="h-16 w-24 shrink-0 rounded-lg bg-[#0b1020] object-contain" />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate text-body-md font-semibold text-fg">{art.name}</span>
              <span className="text-body-sm text-fg-muted">
                {art.width} × {art.height} px · on {ready.length} {ready.length === 1 ? 'screen' : 'screens'} below
              </span>
            </span>
            <button type="button" onClick={() => input.current?.click()} className="inline-flex h-11 items-center rounded-full border border-border-strong bg-bg px-5 text-body-sm font-semibold text-fg hover:border-fg">
              Change the ad
            </button>
            <button type="button" onClick={() => setArtwork(artKey, null)} className="inline-flex h-11 items-center rounded-full px-4 text-body-sm font-semibold text-danger-fg hover:bg-bg">
              Remove
            </button>
          </>
        ) : (
          <>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-body-lg font-semibold text-fg">Drop the ad for {mall.name}</span>
              <span className="text-body-sm text-fg-muted">A PNG or JPG of the artwork. It goes onto all {mall.name}’s screens below straight away, whole, never cropped.</span>
            </span>
            <button type="button" onClick={() => input.current?.click()} className="inline-flex h-11 items-center rounded-full bg-accent px-5 text-body-sm font-semibold text-fg-on-accent hover:bg-accent-hover">
              Choose the ad
            </button>
          </>
        )}
      </div>
      {error ? <p role="alert" className="-mt-2 text-body-sm text-danger-fg">{error}</p> : null}

      <p className="text-body-sm text-fg-muted">
        {ready.length} {ready.length === 1 ? 'screen' : 'screens'} ready · {shown.filter((i) => i.exact).length} exact fit
      </p>

      {ready.length ? <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">{ready.map(card)}</ul> : null}

      {byHand.length ? (
        <section className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="text-body-lg font-semibold text-fg">More screens, placed by hand ({byHand.length})</h2>
            <p className="text-body-sm text-fg-muted">These open in the studio: drag the corners onto the screen, or press Find the screen.</p>
          </div>
          <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">{byHand.map(card)}</ul>
        </section>
      ) : null}
        </>
      )}

      {open ? (
        <MockupStudio
          src={open.src}
          title={`${open.mall} – ${open.title}`}
          specId={open.id}
          layout={open.layout}
          screen={open.screen}
          templateHref={open.template}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </Page>
  );
}

export function MockupMaker() {
  return <RequireSignIn what="the mock-up studio">{() => <Maker />}</RequireSignIn>;
}
