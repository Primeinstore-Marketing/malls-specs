'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useSearchParams } from 'next/navigation';
import { withBasePath } from '@/lib/basePath';
import { useDocumentTitle } from '@/lib/useDocumentTitle';
import { annualVisits, compact, deckMall, earnsAtLeast, isCleared, mallArea, mallName, mallPhoto, profileSource, semShare, thousands, topBand } from '@/lib/insights';
import type { MallContent } from '@/lib/insights';
import { answersFor, CLIENT_ANSWERS } from '@/lib/insights/clientAnswers';
import { Page, RequireSignIn } from '@/components/portal/ui';
import { EmptyState } from '@/components/ui/EmptyState';

/*
 * A mall's one-pager: one A4 landscape page in the layout of the product
 * fact sheets (photo panel on the left, headline numbers, a chart, what's on
 * offer and what clients usually ask). Shown scaled to fit the screen and
 * printed at full size, so "Download PDF" is the browser's Save as PDF.
 */

const W = 1123; // A4 landscape at 96 dpi
const H = 794;
const NAVY = '#1B3769';
const BLUE = '#2861FD';
const INK = '#0D1E3F';
const SOFT = '#F1F4FC';

const month = () => new Date().toLocaleDateString('en-ZA', { month: 'long', year: 'numeric' }).toUpperCase();

function Eyebrow({ children, color = BLUE, className = '' }: { children: ReactNode; color?: string; className?: string }) {
  return <div className={`text-[11.5px] font-bold uppercase tracking-[0.2em] ${className}`} style={{ color }}>{children}</div>;
}

/** The round badge that sits on the corner of a card. */
function Badge({ children, dark = false }: { children: ReactNode; dark?: boolean }) {
  return (
    <span className="absolute -left-3 -top-4 flex h-11 w-11 items-center justify-center rounded-full text-white" style={{ background: BLUE, boxShadow: dark ? '0 0 0 3px #fff' : undefined }} aria-hidden="true">
      {children}
    </span>
  );
}

const ScreenIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8 20h8M12 16v4" /></svg>
);
const CheckIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M4 12.5l5 5L20 6.5" /></svg>
);

interface Stat { value: string; label: string }

/** The three headline numbers, best first, skipping what the mall has no data for. */
function headline(m: MallContent): Stat[] {
  const p = m.profile;
  const visits = annualVisits(m);
  const upper = semShare(m, 'upper');
  const earns = earnsAtLeast(m);
  const screens = m.packages.reduce((n, pkg) => n + (pkg.units ?? 0), 0);
  const all: (Stat | null)[] = [
    visits ? { value: compact(visits), label: 'Visits a year' } : null,
    upper != null ? { value: `${upper}%`, label: 'In SEM 8–10' } : null,
    earns != null ? { value: `${earns}%`, label: 'Earn R30k+ a month' } : null,
    p?.female != null ? { value: `${p.female}%`, label: 'Women' } : null,
    screens ? { value: String(screens), label: 'Screens' } : null,
    m.gla ? { value: `${compact(m.gla)} m²`, label: 'Of shops' } : null,
  ];
  return all.filter((s): s is Stat => Boolean(s)).slice(0, 3);
}

/** Living standard if the mall has it, else age: the bars under the headline. */
function chartOf(m: MallContent): { title: string; bars: { label: string; pct: number }[] } | null {
  const p = m.profile;
  if (p?.sem?.length) return { title: 'Shoppers by living standard (SEM)', bars: p.sem.map((b) => ({ label: b.label.replace('SEM ', ''), pct: Math.round(b.pct) })) };
  if (p?.ageBands.length) return { title: 'Shoppers by age', bars: p.ageBands.map((b) => ({ label: b.band.replace('-', '–'), pct: Math.round(b.pct) })) };
  return null;
}

function Chart({ bars }: { bars: { label: string; pct: number }[] }) {
  const max = Math.max(1, ...bars.map((b) => b.pct));
  return (
    <div className="flex h-full flex-col rounded-[6px] border px-4 pb-2 pt-3" style={{ borderColor: '#E1E5EF' }}>
      <div className="flex flex-1 items-end gap-2.5">
        {bars.map((b) => (
          <div key={b.label} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
            <span className="text-[10px] font-semibold" style={{ color: INK }}>{b.pct}%</span>
            <span className="w-full rounded-t-[2px]" style={{ height: `${Math.max(3, (b.pct / max) * 100)}%`, background: BLUE }} />
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-2.5 border-t pt-1" style={{ borderColor: INK }}>
        {bars.map((b) => <span key={b.label} className="flex-1 text-center text-[11px]" style={{ color: '#4B5870' }}>{b.label}</span>)}
      </div>
    </div>
  );
}

function Sheet({ m, photo }: { m: MallContent; photo: string | null }) {
  const name = mallName(m);
  const p = m.profile;
  const stats = headline(m);
  const chart = chartOf(m);
  const formats = [...new Set(m.packages.map((pkg) => pkg.format))];
  // The questions clients usually ask, answered for this mall's screens. Where the screens stand goes on the media card.
  const answers = answersFor(formats, 8).filter((a) => a.id !== 'placement').slice(0, 4);
  const placement = CLIENT_ANSWERS.find((a) => a.id === 'placement');
  const packages = m.packages.slice(0, 3);
  const age = topBand(m);
  const languages = (p?.languages ?? []).filter((l) => l.pct >= 5).slice(0, 3);
  const nameSize = name.length <= 13 ? 60 : name.length <= 20 ? 46 : name.length <= 28 ? 38 : 32;
  const visitsSource = annualVisits(m) ? 'Visits: landlord’s entrance counts. ' : '';

  return (
    <div className="op-sheet relative flex overflow-hidden bg-white font-body" style={{ width: W, height: H, color: INK, printColorAdjust: 'exact', WebkitPrintColorAdjust: 'exact' }}>
      {/* Photo panel */}
      <div className="relative flex w-[392px] shrink-0 flex-col justify-between overflow-hidden px-10 pb-12 pt-11 text-white" style={{ background: NAVY }}>
        {photo ? <img src={photo} alt="" className="absolute inset-0 h-full w-full object-cover" /> : null}
        <div className="absolute inset-0" style={{ background: photo ? 'linear-gradient(180deg, rgba(27,55,105,0.55) 0%, rgba(27,55,105,0.15) 30%, rgba(13,30,63,0.8) 58%, rgba(13,30,63,0.96) 100%)' : `linear-gradient(160deg, ${BLUE} 0%, ${NAVY} 55%, ${INK} 100%)` }} />
        <img src={withBasePath('/brand/logo-white.svg')} alt="Primedia Malls" className="relative h-[34px] w-auto self-start" />
        <div className="relative flex flex-col gap-4">
          <Eyebrow color="rgba(255,255,255,0.85)">Mall fact sheet · {month()}</Eyebrow>
          <h1 className="font-display font-bold leading-[1.02]" style={{ fontSize: nameSize }}>{name}</h1>
          <p className="text-[17px] leading-snug text-white/90">
            {mallArea(m)}
            {m.gla ? `. ${thousands(m.gla)}\u00a0m² of shops` : ''}
            {formats.length ? `, with ${formats.join(', ').replace(/, ([^,]*)$/, ' and $1')} screens.` : '.'}
          </p>
        </div>
      </div>

      {/* Facts */}
      <div className="flex min-w-0 flex-1 flex-col px-11 pb-6 pt-11">
        <Eyebrow>In-mall media · {m.province}</Eyebrow>
        <div className="mt-3 flex">
          {stats.map((s, i) => (
            <div key={s.label} className={`flex flex-1 flex-col gap-2 ${i ? 'border-l pl-7' : ''}`} style={{ borderColor: '#D5DBE8' }}>
              <span className="font-display text-[50px] font-bold leading-none" style={{ color: BLUE }}>{s.value}</span>
              <span className="text-[13px] font-bold uppercase tracking-[0.16em]">{s.label}</span>
            </div>
          ))}
        </div>
        <p className="mt-3 text-[11px] italic" style={{ color: '#4B5870' }}>{p ? `Shoppers: ${profileSource(m)}.` : 'Shopper profile on request.'}</p>

        <div className="mt-5 flex h-[150px] gap-6">
          {chart ? (
            <div className="flex min-w-0 flex-[1.45] flex-col gap-2">
              <Eyebrow color={INK}>{chart.title}</Eyebrow>
              <div className="min-h-0 flex-1"><Chart bars={chart.bars} /></div>
            </div>
          ) : null}
          <div className="flex min-w-0 flex-1 flex-col justify-center gap-1 rounded-[10px] px-5 py-3" style={{ background: SOFT }}>
            <Eyebrow>Audience</Eyebrow>
            <p className="text-[13.5px] font-bold leading-snug">
              {p?.female != null && p.male != null ? `Women ${p.female}% · Men ${p.male}%` : 'Profile on request'}
            </p>
            <p className="text-[12px] leading-snug" style={{ color: '#4B5870' }}>
              {[age ? `Largest age group ${age.replace('-', '–')}` : null, p?.working != null ? `${p.working}% working` : null, p?.parents != null ? `${p.parents}% parents` : null].filter(Boolean).join(' · ')}
            </p>
            {languages.length ? (
              <>
                <Eyebrow className="mt-1.5">Home language</Eyebrow>
                <p className="text-[12px] leading-snug" style={{ color: '#4B5870' }}>{languages.map((l) => `${l.label} ${Math.round(l.pct)}%`).join(' · ')}</p>
              </>
            ) : null}
          </div>
        </div>

        <div className="mt-8 flex min-h-0 flex-1 gap-6">
          <div className="relative flex min-w-0 flex-1 flex-col rounded-[10px] px-6 pb-4 pt-5" style={{ background: SOFT }}>
            <Badge><ScreenIcon /></Badge>
            <Eyebrow color={INK} className="pl-8 text-[14px]">Media in this mall</Eyebrow>
            {placement && packages.length ? <p className="mt-2 text-[11.5px] italic leading-snug" style={{ color: '#4B5870' }}>{placement.text}</p> : null}
            <div className="mt-1.5 flex min-h-0 flex-1 flex-col overflow-hidden">
              {packages.length ? packages.map((pkg, i) => (
                <div key={pkg.code} className={`py-2 ${i ? 'border-t' : ''}`} style={{ borderColor: '#D5DBE8' }}>
                  <div className="text-[13.5px] font-bold" style={{ color: NAVY }}>{pkg.units ?? ''} {pkg.format}{pkg.units && pkg.units > 1 ? ' screens' : ' screen'}</div>
                  <p className="line-clamp-2 text-[11.5px] leading-snug">{pkg.sites}</p>
                </div>
              )) : <p className="text-[13px]">Packages for this mall are available on request.</p>}
              {m.packages.length > packages.length ? <p className="mt-auto pt-1 text-[11px] font-semibold" style={{ color: BLUE }}>+ {m.packages.length - packages.length} more package{m.packages.length - packages.length === 1 ? '' : 's'}</p> : null}
            </div>
          </div>
          <div className="relative flex min-w-0 flex-1 flex-col rounded-[10px] px-6 pb-4 pt-5 text-white" style={{ background: NAVY }}>
            <Badge dark><CheckIcon /></Badge>
            <Eyebrow color="#fff" className="pl-8 text-[14px]">Good to know</Eyebrow>
            <div className="mt-3 flex flex-1 flex-col">
              {answers.map((q, i) => (
                <div key={q.id} className={`py-2 ${i ? 'border-t border-white/25' : ''}`}>
                  <div className="text-[13.5px] font-bold">{q.title}</div>
                  <p className="text-[11.5px] leading-snug text-white/85">{q.text}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
        <p className="mt-3 text-[9.5px]" style={{ color: '#6B7588' }}>{visitsSource}Subject to availability; sites may change and units are confirmed on booking.</p>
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

function OnePager({ id }: { id: string }) {
  const m = deckMall(id);
  useDocumentTitle(m ? `${mallName(m)} – Primedia Malls fact sheet` : null);
  if (!m) return <Page><EmptyState page title="We don’t have that mall." description="Pick one from the list of malls." /></Page>;
  const photo = mallPhoto(m.id);
  // Only photos cleared for use outside Primedia go on a sheet for clients.
  const cleared = isCleared(photo) ? photo.src : null;
  return (
    <div className="mx-auto flex w-full max-w-[1203px] flex-col gap-5 px-4 py-8 sm:px-10 print:m-0 print:max-w-none print:p-0">
      <style>{`@media print { @page { size: A4 landscape; margin: 0; } html, body { background: #fff !important; } .op-frame { height: auto !important; } .op-scale { transform: none !important; } .op-sheet { break-inside: avoid; } }`}</style>
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div className="flex flex-col gap-1">
          <Link href={`/insights/mall?id=${m.id}`} className="text-body-sm font-semibold text-fg-muted hover:text-fg">← {mallName(m)}</Link>
          <h1 className="text-display-sm text-fg">One-pager</h1>
        </div>
        <button type="button" onClick={() => window.print()} className="inline-flex h-11 items-center rounded-full bg-accent px-6 text-body-sm font-semibold text-fg-on-accent hover:bg-accent-hover">
          Download PDF
        </button>
      </div>
      {photo && !cleared ? (
        <p className="rounded-xl bg-warning-bg px-4 py-3 text-body-sm text-warning-fg print:hidden">
          This mall’s photo isn’t cleared for clients yet, so the sheet uses the plain panel. An admin can clear it in Site admin → Photos, or upload a new one.
        </p>
      ) : null}
      <Fit><Sheet m={m} photo={cleared} /></Fit>
      <p className="text-body-sm text-fg-muted print:hidden">In the print window, choose “Save as PDF”. The page is A4 landscape with no margins; turn on background graphics if the colours are missing.</p>
    </div>
  );
}

export function MallOnePager() {
  const id = useSearchParams().get('id') ?? '';
  return <RequireSignIn what="the mall one-pager">{() => <OnePager id={id} />}</RequireSignIn>;
}
