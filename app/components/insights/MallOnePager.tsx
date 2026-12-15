'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import { withBasePath } from '@/lib/basePath';
import { useDocumentTitle } from '@/lib/useDocumentTitle';
import { DECK_MALLS, deckMall, mallArea, mallName } from '@/lib/insights';
import { onePagerContent } from '@/lib/insights/onePager';
import type { OnePagerContent } from '@/lib/insights/onePager';
import { Page, RequireSignIn } from '@/components/portal/ui';
import { EmptyState } from '@/components/ui/EmptyState';

/*
 * A mall's one-pager: one 16:9 page in the layout of the product fact
 * sheets (photo panel, headline numbers, a chart, the media on offer and
 * "Why this mall", which answers what clients usually ask with the mall's
 * own data). Shown scaled to fit the screen and printed at full size, so
 * "Download PDF" is the browser's Save as PDF; "Download PowerPoint" builds
 * the same sheet as a slide (lib/insights/onePagerPptx.ts).
 */

const W = 1280; // 13.333 × 7.5 in at 96 dpi, the size of the PowerPoint slide
const H = 720;
const NAVY = '#1B3769';
const BLUE = '#2861FD';
const INK = '#0D1E3F';
const MUTED = '#4B5870';
const SOFT = '#F1F4FC';
const LINE = '#D5DBE8';

function Eyebrow({ children, color = BLUE, className = '' }: { children: ReactNode; color?: string; className?: string }) {
  return <div className={`text-[11.5px] font-bold uppercase tracking-[0.2em] ${className}`} style={{ color }}>{children}</div>;
}

/** The square badge on the corner of a card. */
function Badge({ children }: { children: ReactNode }) {
  return (
    <span className="absolute -left-3 -top-[18px] flex h-11 w-11 items-center justify-center text-white" style={{ background: BLUE, boxShadow: '0 0 0 2px #fff' }} aria-hidden="true">
      {children}
    </span>
  );
}

const ScreenIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="12" rx="1" /><path d="M8 20h8M12 16v4" /></svg>
);
const CheckIcon = ({ size = 20 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M4 12.5l5 5L20 6.5" /></svg>
);

function Chart({ bars }: { bars: readonly { readonly label: string; readonly pct: number }[] }) {
  const max = Math.max(1, ...bars.map((b) => b.pct));
  return (
    <div className="flex h-full flex-col px-3 pb-1 pt-1">
      <div className="flex flex-1 items-end">
        {bars.map((b) => (
          <div key={b.label} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
            <span className="text-[11px] font-bold" style={{ color: INK }}>{b.pct}%</span>
            {/* Slim bars, whatever the number of them, so four bands don't turn into blocks. */}
            <span className="w-[58%] max-w-[44px]" style={{ height: `${Math.max(2, (b.pct / max) * 100)}%`, background: BLUE }} />
          </div>
        ))}
      </div>
      <div className="flex border-t pt-1" style={{ borderColor: INK }}>
        {bars.map((b) => <span key={b.label} className="flex-1 text-center text-[11.5px]" style={{ color: MUTED }}>{b.label}</span>)}
      </div>
    </div>
  );
}

function Sheet({ c }: { c: OnePagerContent }) {
  const nameSize = c.name.length <= 11 ? 58 : c.name.length <= 20 ? 46 : c.name.length <= 28 ? 38 : 32;
  const a = c.audience;
  return (
    <div className="op-sheet relative flex overflow-hidden bg-white font-body" style={{ width: W, height: H, color: INK, printColorAdjust: 'exact', WebkitPrintColorAdjust: 'exact' }}>
      {/* Photo panel */}
      <div className="relative flex w-[442px] shrink-0 flex-col justify-between overflow-hidden px-[43px] pb-11 pt-12 text-white" style={{ background: NAVY }}>
        {c.photo ? <img src={c.photo} alt="" className="absolute inset-0 h-full w-full object-cover" /> : null}
        <div className="absolute inset-0" style={{ background: c.photo ? 'linear-gradient(180deg, rgba(27,55,105,0.55) 0%, rgba(27,55,105,0.2) 32%, rgba(13,30,63,0.82) 56%, rgba(13,30,63,0.96) 100%)' : `linear-gradient(160deg, ${BLUE} 0%, ${NAVY} 55%, ${INK} 100%)` }} />
        <img src={withBasePath('/brand/logo-white.svg')} alt="Primedia Malls" className="relative h-[34px] w-auto self-start" />
        <div className="relative flex flex-col gap-4">
          <Eyebrow color="rgba(255,255,255,0.85)">{c.kicker}</Eyebrow>
          <h1 className="font-display font-bold leading-[1.02]" style={{ fontSize: nameSize }}>{c.name}</h1>
          <p className="text-[17px] leading-snug text-white/90">{c.intro}</p>
        </div>
      </div>

      {/* Facts: a 760px column, every row the full width */}
      <div className="flex min-w-0 flex-1 flex-col px-10 pb-6 pt-9">
        <Eyebrow>{c.eyebrow}</Eyebrow>
        <div className="mt-3 grid grid-cols-3">
          {c.stats.map((s, i) => (
            <div key={s.label} className={`flex flex-col gap-1.5 ${i ? 'border-l pl-6' : ''}`} style={{ borderColor: LINE }}>
              <span className="font-display text-[44px] font-bold leading-none" style={{ color: BLUE }}>{s.value}</span>
              <span className="text-[12px] font-bold uppercase tracking-[0.14em]">{s.label}</span>
            </div>
          ))}
        </div>
        <p className="mt-2.5 text-[11px] italic" style={{ color: MUTED }}>{c.source}</p>

        {/* Who shops here: the chart and the audience, one height */}
        <div className="mt-4 grid h-[138px] shrink-0 grid-cols-2 gap-5">
          <div className="flex min-w-0 flex-col gap-2 border px-4 pb-2 pt-3" style={{ borderColor: LINE }}>
            <Eyebrow color={INK}>{c.chart?.title ?? 'Shoppers'}</Eyebrow>
            <div className="min-h-0 flex-1">{c.chart ? <Chart bars={c.chart.bars} /> : <p className="text-[13px]" style={{ color: MUTED }}>Shopper profile on request.</p>}</div>
          </div>
          <div className="flex min-w-0 flex-col gap-3 px-5 py-3" style={{ background: SOFT }}>
            <Eyebrow>Audience</Eyebrow>
            {a.female != null && a.male != null ? (
              <div className="flex flex-col gap-1">
                <div className="flex justify-between text-[13px] font-bold"><span>Women {a.female}%</span><span>Men {a.male}%</span></div>
                <div className="flex h-2 gap-[2px]"><span style={{ width: `${a.female}%`, background: BLUE }} /><span style={{ width: `${a.male}%`, background: NAVY }} /></div>
              </div>
            ) : null}
            <div className="grid grid-cols-4 gap-3">
              {a.facts.map((f) => (
                <div key={f.label} className="flex min-w-0 flex-col">
                  <span className="whitespace-nowrap text-[18px] font-bold leading-tight" style={{ color: NAVY }}>{f.value}</span>
                  <span className="text-[10.5px] leading-tight" style={{ color: MUTED }}>{f.label}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* What's on offer, and why it works here: two equal cards */}
        <div className="mt-8 grid min-h-0 flex-1 grid-cols-2 grid-rows-1 gap-5">
          <div className="relative flex min-h-0 flex-col px-6 pb-3.5 pt-5" style={{ background: SOFT }}>
            <Badge><ScreenIcon /></Badge>
            <Eyebrow color={INK} className="pl-8 text-[13px]">Media in this mall</Eyebrow>
            <div className="mt-3 flex flex-col">
              {c.media.length ? c.media.map((m, i) => (
                <div key={i} className={`flex items-start gap-3 py-1.5 ${i ? 'border-t' : ''}`} style={{ borderColor: LINE }}>
                  <span className="w-10 shrink-0 font-display text-[28px] font-bold leading-none" style={{ color: BLUE }}>{m.count}</span>
                  <span className="flex min-w-0 flex-col">
                    <span className="text-[13.5px] font-bold" style={{ color: NAVY }}>{m.title}</span>
                    <span className="line-clamp-2 text-[11.5px] leading-snug">{m.where}</span>
                  </span>
                </div>
              )) : <p className="text-[13px]">Packages for this mall are available on request.</p>}
              {c.moreMedia ? <p className="pt-1 text-[12px] font-semibold" style={{ color: BLUE }}>+ {c.moreMedia} more kind{c.moreMedia === 1 ? '' : 's'} of screen</p> : null}
            </div>
            <div className="mt-auto border-t pt-2.5" style={{ borderColor: LINE }}>
              <Eyebrow color={INK} className="text-[10px]">Every booking includes</Eyebrow>
              <ul className="mt-1.5 flex flex-col gap-0.5">
                {c.promises.map((p) => (
                  <li key={p} className="flex items-center gap-2 text-[12px] font-semibold" style={{ color: NAVY }}>
                    <span style={{ color: BLUE }}><CheckIcon size={15} /></span>{p}
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <div className="relative flex min-h-0 flex-col px-6 pb-3 pt-5 text-white" style={{ background: NAVY }}>
            <Badge><CheckIcon /></Badge>
            <Eyebrow color="#fff" className="pl-8 text-[13px]">Why this mall</Eyebrow>
            <div className="mt-2 flex min-h-0 flex-1 flex-col justify-around">
              {c.why.map((p, i) => (
                <div key={p.title} className={`py-1 ${i ? 'border-t border-white/20' : ''}`}>
                  <div className="text-[13.5px] font-bold">{p.title}</div>
                  <p className="text-[11.5px] leading-[1.3] text-white/85">{p.text}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
        <p className="mt-2.5 text-[9.5px]" style={{ color: '#6B7588' }}>{c.footnote}</p>
      </div>
    </div>
  );
}

/** Fits the full-size sheet to the width of the screen. Printing uses it at full size. */
function Fit({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setScale(Math.min(1, el.clientWidth / W)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={box} className="op-frame w-full" style={{ height: H * scale }}>
      <div className="op-scale origin-top-left shadow-3 print:shadow-none" style={{ transform: `scale(${scale})`, width: W, height: H }}>{children}</div>
    </div>
  );
}

/** "New one-pager" from the menu: pick the mall first. */
function PickMall() {
  useDocumentTitle('New one-pager');
  const [query, setQuery] = useState('');
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const malls = [...DECK_MALLS]
    .sort((a, b) => mallName(a).localeCompare(mallName(b)))
    .filter((m) => words.every((w) => `${mallName(m)} ${mallArea(m)}`.toLowerCase().includes(w)));
  return (
    <Page>
      <header className="flex flex-col gap-2">
        <h1 className="text-display-xl text-fg">New one-pager</h1>
        <p className="max-w-prose text-body-lg text-fg-muted">A one-page fact sheet for a mall, ready to send to a client as a PDF. Pick the mall.</p>
      </header>
      <input
        type="search"
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search malls or towns"
        aria-label="Search malls or towns"
        className="h-12 w-full max-w-xl rounded-full border border-border-strong bg-bg px-5 text-body-md text-fg placeholder:text-fg-subtle focus:border-accent focus:outline-none"
      />
      {malls.length ? (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {malls.map((m) => (
            <Link key={m.id} href={`/insights/one-pager?id=${m.id}&from=list`} className="group flex items-center justify-between gap-3 rounded-xl border border-border bg-bg px-4 py-3 hover:border-accent">
              <span className="flex min-w-0 flex-col">
                <strong className="truncate text-body-md font-semibold text-fg">{mallName(m)}</strong>
                <span className="truncate text-body-sm text-fg-muted">{mallArea(m)}</span>
              </span>
              <span className="text-fg-muted transition-transform group-hover:translate-x-1 group-hover:text-accent" aria-hidden="true">→</span>
            </Link>
          ))}
        </div>
      ) : (
        <p className="text-body-md text-fg-muted">No mall matches “{query}”.</p>
      )}
    </Page>
  );
}


/** Where the sales person came from, so the back link returns there. */
type From = 'mall' | 'list' | 'data';

function OnePager({ id, from }: { id: string; from: From }) {
  const m = deckMall(id);
  useDocumentTitle(m ? `${mallName(m)} – Primedia Malls fact sheet` : null);
  const [making, setMaking] = useState<'idle' | 'busy' | 'failed'>('idle');
  if (!m) return <Page><EmptyState page title="We don’t have that mall." description="Pick one from the list of malls." /></Page>;
  const c = onePagerContent(m);
  const powerPoint = async () => {
    setMaking('busy');
    try {
      const { downloadOnePager } = await import('@/lib/insights/onePagerPptx');
      await downloadOnePager(c);
      setMaking('idle');
    } catch {
      setMaking('failed');
    }
  };
  return (
    <div className="mx-auto flex w-full max-w-[1360px] flex-col gap-5 px-4 py-8 sm:px-10 print:m-0 print:max-w-none print:p-0">
      <style>{`@media print { @page { size: 13.333in 7.5in; margin: 0; } html, body { background: #fff !important; } .op-frame { height: auto !important; } .op-scale { transform: none !important; } .op-sheet { break-inside: avoid; } }`}</style>
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="flex flex-col gap-1">
          <nav aria-label="Back" className="flex flex-wrap gap-x-4 gap-y-1 text-body-sm font-semibold">
            {from === 'list' ? (
              <Link href="/insights/one-pager" className="text-accent hover:underline">← All malls</Link>
            ) : from === 'data' ? (
              <Link href="/insights/data" className="text-accent hover:underline">← Mall data</Link>
            ) : (
              <Link href={`/insights/mall?id=${m.id}`} className="text-accent hover:underline">← {mallName(m)}</Link>
            )}
            {from !== 'mall' ? <Link href={`/insights/mall?id=${m.id}`} className="text-fg-muted hover:text-fg">{mallName(m)}’s insights</Link> : null}
            {from !== 'list' ? <Link href="/insights/one-pager" className="text-fg-muted hover:text-fg">Another mall</Link> : null}
          </nav>
          <h1 className="text-display-sm text-fg">One-pager</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {making === 'failed' ? <span role="alert" className="text-body-sm font-semibold text-danger-fg">The PowerPoint couldn’t be made. Try again.</span> : null}
          <button type="button" onClick={powerPoint} disabled={making === 'busy'} className="inline-flex h-11 items-center rounded-full border border-border-strong px-5 text-body-sm font-semibold text-fg hover:border-fg disabled:opacity-60">
            {making === 'busy' ? 'Making the PowerPoint…' : 'Download PowerPoint'}
          </button>
          <button type="button" onClick={() => window.print()} className="inline-flex h-11 items-center rounded-full bg-accent px-6 text-body-sm font-semibold text-fg-on-accent hover:bg-accent-hover">
            Download PDF
          </button>
        </div>
      </div>
      {c.photoPending ? (
        <p className="rounded-xl bg-warning-bg px-4 py-3 text-body-sm text-warning-fg print:hidden">
          This mall’s photo isn’t cleared for clients yet, so the sheet uses the plain panel. An admin can clear it in Site admin → Photos, or upload a new one.
        </p>
      ) : null}
      <Fit><Sheet c={c} /></Fit>
      <p className="text-body-sm text-fg-muted print:hidden">For the PDF, choose “Save as PDF” in the print window, with background graphics on. The PowerPoint is the same sheet as one slide, ready to edit.</p>
    </div>
  );
}

export function MallOnePager() {
  const params = useSearchParams();
  const id = params.get('id') ?? '';
  const f = params.get('from');
  const from: From = f === 'list' || f === 'data' ? f : 'mall';
  return <RequireSignIn what="the mall one-pager">{() => (id ? <OnePager id={id} from={from} /> : <PickMall />)}</RequireSignIn>;
}
