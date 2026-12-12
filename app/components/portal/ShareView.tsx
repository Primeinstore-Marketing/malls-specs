'use client';

import Image from 'next/image';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MockupGallery } from './MockupGallery';
import type { ReactNode } from 'react';
import { withBasePath } from '@/lib/basePath';
import { api } from '@/lib/api';
import { isCleared, packagePhotos } from '@/lib/insights';
import { EmailButton } from '@/components/ui/EmailButton';
import { refreshLiveData, useLiveData } from '@/lib/liveData';
import { days, docKind, docWords, formatDate, formatRange, includesRateCard, includesSiteList, itemLabel, phase } from '@/lib/portal/logic';
import { PERIOD_LABEL, hasRates, pricedLines, rand, rateTotals } from '@/lib/portal/rates';
import { artworkSizes, campaignScreens, creativeGroups, creativeLabel } from '@/lib/portal/screens';
import type { CreativeGroup } from '@/lib/portal/screens';
import { SizeDownloads } from './SizeDownloads';
import { CreativeGroups, creativeSummary } from './CreativeGroups';
import { DeckPreview } from './DeckPreview';
import type { PreviewSlide } from '@/lib/portal/deck';
import type { BookedScreen } from '@/lib/portal/screens';
import { entryKeyFor, entryPhoto, itemKey, mallEntries, mallFacts, rowsFor } from '@/lib/portal/mallScreens';
import type { MallEntry, ScreenRow } from '@/lib/portal/mallScreens';
import { decodeProposal, proposalUrl } from '@/lib/portal/share';
import type { SharedProposal } from '@/lib/portal/share';
import { portal, usePortalState, usePortalUser } from '@/lib/portal/store';
import type { Campaign, CampaignItem, NewCampaignItem, PortalUser } from '@/lib/portal/types';
import { Zoomable } from '@/components/ui/ImageViewer';

/**
 * The client's booking page, opened from the link in their email — no
 * account needed. It answers: which screens, where, when, what they look
 * like, who shops there, and what artwork to send. While it's a proposal the
 * client can remove screens, add screens from any mall and propose new dates;
 * "Send changes" emails the account manager a link to the edited proposal.
 * Edits are kept in this browser until sent. A proposal downloads as the
 * PowerPoint sales send; a site list prints as a PDF ("Download PDF").
 *
 * Public page: only uploaded or rights-cleared photos are shown.
 */

/** The screen drawn in its own proportions. */
export function Shape({ w, h, size = 56 }: { w: number | null; h: number | null; size?: number }) {
  if (!w || !h) return <span className="block rounded-md border border-dashed border-border-strong" style={{ width: size, height: size * 0.6 }} aria-hidden="true" />;
  const scale = size / Math.max(w, h);
  // Printed even when the browser leaves out background graphics (the PDF a client keeps).
  return <span className="block rounded-[3px] bg-gradient-to-br from-accent to-brand-surface" style={{ width: w * scale, height: h * scale, printColorAdjust: 'exact', WebkitPrintColorAdjust: 'exact' }} aria-hidden="true" />;
}

const res = (s: { width: number | null; height: number | null }) => (s.width && s.height ? `${s.width} × ${s.height} px` : 'Size to be confirmed');

/** The shared document as a campaign, so the PowerPoint and Excel builders can make the client's copy. */
function sharedCampaign(p: SharedProposal): Campaign {
  return {
    id: p.id, name: p.name, kind: p.kind, clientId: null,
    prospect: p.client && p.client !== 'No client yet' ? { company: p.client, name: '', email: '' } : null,
    objective: p.objective, start: p.start, end: p.end, audience: null, status: p.status,
    createdBy: '', createdAt: p.at, updatedAt: p.at, items: p.items, events: [], rateCard: p.rateCard ?? null, mockups: p.mockups ?? [],
  };
}

/** Who sent it, as the builders want it. */
const sharedSender = (p: SharedProposal): PortalUser => ({ id: '', name: p.from?.name ?? 'Primedia Malls', title: p.from?.title ?? '', email: p.from?.email ?? '', role: 'sales' });

/** The proposal's prices, as on the rate card sales filled in. */
function Investment({ p, title = 'Investment' }: { p: SharedProposal; title?: string }) {
  const rows = pricedLines(p).filter((r) => r.line.rate != null);
  const t = rateTotals(p);
  const per = p.rateCard?.per ?? 'week';
  const periodsHead = { week: 'Weeks', '4 weeks': '4-week periods', month: 'Months', flight: 'Flights' }[per];
  return (
    <section className="flex flex-col gap-4" aria-labelledby="invest-title">
      <h2 id="invest-title" className="text-display-sm text-fg">{title}</h2>
      <div className="overflow-x-auto rounded-3xl bg-bg">
        <table className="w-full min-w-[560px] text-left text-body-sm">
          <thead className="text-label-md uppercase text-fg-muted">
            <tr className="border-b border-border">
              <th className="px-4 py-3 font-semibold">Media</th>
              <th className="px-4 py-3 text-right font-semibold">Rate {PERIOD_LABEL[per]}</th>
              <th className="px-4 py-3 text-right font-semibold">Discount</th>
              <th className="px-4 py-3 text-right font-semibold">{periodsHead}</th>
              <th className="px-4 py-3 text-right font-semibold">Total</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.item.id} className="border-b border-border last:border-0">
                <td className="px-4 py-3 text-fg">{itemLabel(r.item)}</td>
                <td className="px-4 py-3 text-right tabular-nums text-fg">{rand(r.line.rate ?? 0)}</td>
                <td className="px-4 py-3 text-right tabular-nums text-fg-muted">{r.line.discount ? `${r.line.discount}%` : '—'}</td>
                <td className="px-4 py-3 text-right tabular-nums text-fg-muted">{r.periods}</td>
                <td className="px-4 py-3 text-right font-semibold tabular-nums text-fg">{rand(r.total)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="text-fg">
            {t.discount > 0 ? <tr><td colSpan={4} className="px-4 pt-3 text-right text-fg-muted">Discount</td><td className="px-4 pt-3 text-right tabular-nums">– {rand(t.discount)}</td></tr> : null}
            <tr><td colSpan={4} className="px-4 pt-3 text-right text-fg-muted">Total excluding VAT</td><td className="px-4 pt-3 text-right font-semibold tabular-nums">{rand(t.net)}</td></tr>
            {p.rateCard?.vat ? <tr><td colSpan={4} className="px-4 pt-1 text-right text-fg-muted">VAT (15%)</td><td className="px-4 pt-1 text-right tabular-nums">{rand(t.vat)}</td></tr> : null}
            {p.rateCard?.vat ? <tr><td colSpan={4} className="px-4 pb-3 pt-1 text-right font-semibold">Total including VAT</td><td className="px-4 pb-3 pt-1 text-right text-body-md font-semibold tabular-nums">{rand(t.total)}</td></tr> : <tr><td colSpan={5} className="pb-3" /></tr>}
          </tfoot>
        </table>
      </div>
      {p.rateCard?.note ? <p className="whitespace-pre-line text-body-sm text-fg-muted">{p.rateCard.note}</p> : null}
    </section>
  );
}

/** Quick reasons a client can tap when declining. */
const DECLINE_REASONS = ['Budget', 'Timing', 'Different malls or screens', 'Not going ahead', 'Other'] as const;

/** What sales sees when a client declines: starts with "Declined", so the campaign page can tell it apart from changes. */
export const DECLINED_PREFIX = 'Declined by the client';
const declineNote = (reason: string, more: string) => `${DECLINED_PREFIX}. Reason: ${reason}.${more ? ` ${more}` : ''}`;

function statusLine(p: SharedProposal): { text: string; tone: string } {
  const ph = phase({ status: p.status, start: p.start, end: p.end } as Campaign);
  if (ph === 'live') return { text: '● Live now', tone: 'bg-success-bg text-success-fg' };
  if (ph === 'completed') return { text: 'Finished', tone: 'bg-bg-muted text-fg-muted' };
  if (p.status === 'booked') return { text: 'Booked', tone: 'bg-success-bg text-success-fg' };
  if (p.status === 'approved') return { text: 'Approved — confirming', tone: 'bg-accent-subtle text-accent' };
  if (p.status === 'changes') return { text: 'Changes sent to Primedia', tone: 'bg-accent-subtle text-accent' };
  return { text: `${docWords(p).Noun} — waiting for your approval`, tone: 'bg-warning-bg text-warning-fg' };
}

/* ---------- The client's edits, kept in this browser until sent ---------- */

interface Edits {
  readonly items: readonly NewCampaignItem[];
  readonly start: string | null;
  readonly end: string | null;
}

const strip = (i: CampaignItem | NewCampaignItem): NewCampaignItem => {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { id, ...rest } = i as CampaignItem;
  return rest as NewCampaignItem;
};

function useEdits(p: SharedProposal) {
  const key = `malls-specs:share:${p.id}:${p.at}`;
  const initial: Edits = { items: p.items.map(strip), start: p.start, end: p.end };
  const [edits, setEdits] = useState<Edits>(initial);
  const loaded = useRef(false);
  useEffect(() => {
    try {
      const saved = localStorage.getItem(key);
      if (saved) setEdits(JSON.parse(saved) as Edits);
    } catch {
      /* private window: edits just aren't kept */
    }
    loaded.current = true;
  }, [key]);
  useEffect(() => {
    if (!loaded.current) return;
    try {
      localStorage.setItem(key, JSON.stringify(edits));
    } catch {
      /* ignore */
    }
  }, [key, edits]);
  const reset = () => {
    setEdits(initial);
    try {
      localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  };
  return [edits, setEdits, reset] as const;
}

/* ---------- Approval on this page ---------- */

interface Approved {
  readonly name: string;
  readonly at: string;
}

/** Whether this proposal has been approved here: remembered in this browser, and checked with the API. */
function useApproval(p: SharedProposal) {
  const key = `malls-specs:approved:${p.id}:${p.at}`;
  const [approved, setApproved] = useState<Approved | null>(null);
  useEffect(() => {
    try {
      const saved = localStorage.getItem(key);
      if (saved) setApproved(JSON.parse(saved) as Approved);
    } catch {
      /* ignore */
    }
    api
      .approvals([p.id])
      .then(({ approvals }) => {
        const mine = approvals.filter((a) => a.at >= p.at).pop();
        if (mine) setApproved({ name: mine.name, at: mine.at });
      })
      .catch(() => {});
  }, [key, p.id, p.at]);
  const remember = (a: Approved) => {
    setApproved(a);
    try {
      localStorage.setItem(key, JSON.stringify(a));
    } catch {
      /* ignore */
    }
  };
  return [approved, remember] as const;
}

/* ---------- Small pieces ---------- */

/** A screen's thumbnail: click for the large photo, the spec, the spec sheet and the template. */
function Photo({ src, w, h, className, title, specId, note }: { src: string | null; w: number | null; h: number | null; className: string; title: string; specId: string | null; note?: string | null }) {
  return (
    <Zoomable src={src} title={title} specId={specId} note={note} className={className}>
      <span className="flex h-full w-full items-center justify-center bg-bg-subtle">
        <Shape w={w} h={h} size={44} />
      </span>
    </Zoomable>
  );
}

function Facts({ facts, max = 6 }: { facts: readonly string[]; max?: number }) {
  if (!facts.length) return null;
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Who shops here">
      {facts.slice(0, max).map((f) => (
        <li key={f} className="rounded-full bg-bg-subtle px-2.5 py-1 text-[12px] font-medium text-fg-muted">{f}</li>
      ))}
    </ul>
  );
}

const btnPrimary = 'inline-flex h-11 items-center rounded-full bg-accent px-5 text-body-sm font-semibold text-fg-on-accent hover:bg-accent-hover';
/**
 * The documents (PowerPoint, site list PDF, rate card in Excel) and each
 * creative's spec sheet and After Effects template, together at the top of
 * the page. The PDF shows it too (without the document buttons, which only
 * work on the page), so the PDF matches the page.
 */
function Downloads({
  powerPoint,
  siteList,
  rateCard,
  creatives,
  supply,
}: {
  powerPoint: { ready: boolean; failed: boolean; onClick: () => void } | null;
  siteList: (() => void) | null;
  rateCard: { busy: boolean; priced: boolean; onClick: () => void } | null;
  creatives: readonly CreativeGroup[];
  /** What the client supplies: heads the panel when there's a site list. */
  supply: ReactNode;
}) {
  const docs = Boolean(powerPoint || siteList || rateCard);
  if (!docs && !creatives.length) return null;
  return (
    <section className={`flex flex-col gap-4 rounded-3xl bg-bg p-5 sm:p-6 print:border print:border-border ${creatives.length ? '' : 'print:hidden'}`} aria-labelledby="downloads-title">
      {supply}
      <h2 id="downloads-title" className={`text-body-lg font-semibold text-fg ${supply ? 'border-t border-border pt-4' : ''}`}>Downloads</h2>
      {docs ? (
        <div className="flex flex-wrap gap-2 print:hidden">
          {powerPoint ? (
            <button type="button" disabled={!powerPoint.ready} onClick={powerPoint.onClick} className={`${btnSecondary} disabled:opacity-60`}>
              {powerPoint.ready ? 'Proposal (PowerPoint)' : powerPoint.failed ? 'PowerPoint unavailable' : 'Preparing PowerPoint…'}
            </button>
          ) : null}
          {siteList ? <button type="button" onClick={siteList} className={btnSecondary}>Site list (PDF)</button> : null}
          {rateCard ? (
            <button type="button" disabled={rateCard.busy || !rateCard.priced} title={rateCard.priced ? '' : 'No prices yet'} onClick={rateCard.onClick} className={`${btnSecondary} disabled:opacity-60`}>
              {rateCard.busy ? 'Preparing Excel…' : 'Rate card (Excel)'}
            </button>
          ) : null}
        </div>
      ) : null}
      {creatives.length ? (
        <div className={`flex flex-col gap-3 ${docs ? 'border-t border-border pt-4 print:border-0 print:pt-0' : ''}`}>
          <span className="text-label-md font-semibold uppercase text-fg-subtle">Spec sheets and templates</span>
          <ul className="flex flex-col gap-3">
            {creatives.map((g, i) => (
              <li key={g.key} className="flex flex-col gap-1 sm:flex-row sm:items-start sm:gap-4 print:break-inside-avoid print:flex-row print:gap-4">
                <span className="shrink-0 text-body-sm font-semibold text-fg sm:w-72 print:w-72">Creative {i + 1} · {creativeLabel(g)}</span>
                {g.files.length ? <SizeDownloads files={g.files} /> : (
                  <span className="text-body-sm text-fg-muted">{g.width ? 'Primedia will send the spec sheet and template.' : 'Primedia will confirm the size, then send the spec sheet and template.'}</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

const btnSecondary = 'inline-flex h-11 items-center rounded-full border border-border-strong bg-bg px-5 text-body-sm font-semibold text-fg hover:border-fg';
const btnSmall = 'inline-flex h-9 shrink-0 items-center rounded-full border px-3 text-body-sm font-semibold';

/* ---------- The page ---------- */

function Booking({ p, shareKey, changesPending = false, reload }: { p: SharedProposal; shareKey?: string; changesPending?: boolean; reload?: () => void }) {
  const params = useSearchParams();
  const live = useLiveData();
  const { catalogue } = live;
  // This page sits outside the site's shell, so it loads admin edits itself:
  // chosen screens and templates, uploads, mall data and photo rights.
  useEffect(() => {
    if (live.status === 'idle') void refreshLiveData();
  }, [live.status]);
  const entries = useMemo(() => mallEntries(catalogue, undefined, live.version), [catalogue, live.version]);
  const rowCache = useMemo(() => new Map<string, ScreenRow[]>(), [catalogue, live.version]);
  const rowsOf = (e: MallEntry) => {
    if (!rowCache.has(e.key)) rowCache.set(e.key, rowsFor(e, catalogue, true));
    return rowCache.get(e.key)!;
  };
  const byKey = useMemo(() => new Map(entries.map((e) => [e.key, e])), [entries]);

  const ph = phase({ status: p.status, start: p.start, end: p.end } as Campaign);
  const [approved, rememberApproval] = useApproval(p);
  const [approving, setApproving] = useState(false);
  // ?preview=1: sales previewing what the client sees (in "Preview & download"); nothing can be approved or sent from it.
  const previewOnly = params.get('preview') === '1';
  const editable = !previewOnly && !approved && !['approved', 'booked', 'declined'].includes(p.status) && ph !== 'live' && ph !== 'completed';
  const [edits, setEdits, resetEdits] = useEdits(p);
  const items: CampaignItem[] = edits.items.map((i) => ({ ...i, id: itemKey(i) }) as CampaignItem);
  const current = new Set(items.map((i) => i.id));
  const original = new Set(p.items.map(itemKey));
  const added = items.filter((i) => !original.has(i.id));
  const removed = p.items.filter((i) => !current.has(itemKey(i))).map((i) => ({ ...i, id: itemKey(i) }) as CampaignItem);
  const datesChanged = edits.start !== p.start || edits.end !== p.end;
  // The client approves the site list as a whole or asks for changes; they don't edit lines here.
  const editingLines = false;
  const changed = editingLines && (added.length > 0 || removed.length > 0 || datesChanged);

  const screens = useMemo(() => campaignScreens(items, catalogue), [items, catalogue, live.version]);
  const removedScreens = useMemo(() => campaignScreens(removed, catalogue), [removed, catalogue]);
  const { sizes, unknown } = artworkSizes(screens);
  // Every line of the proposal, in order (a client's site list keeps its own numbering).
  const lines = items
    .flatMap((item) => screens.filter((x) => x.itemId === item.id).map((screen) => ({ item, screen })))
    .sort((a, b) => (a.screen.site?.no ?? 0) - (b.screen.site?.no ?? 0));
  // The creative to supply: one group per artwork size (or kind of site while its size is unknown).
  const creatives = creativeGroups(items, screens);
  const unitWord = lines.some((l) => l.screen.site) ? 'site' : 'screen';
  const total = screens.reduce((s, x) => s + x.qty, 0);
  const flight = days(edits.start, edits.end);
  const status = approved ? { text: 'Approved — Primedia is confirming', tone: 'bg-success-bg text-success-fg' } : statusLine(p);
  const first = p.from?.name.split(' ')[0] ?? 'your account manager';
  // A proposal is approved as a proposal, whatever it holds (screens, a site list, a rate card).
  // Only a document sales made as a site list is approved as one.
  const w = docWords(p);
  // A proposal can carry a site list and a rate card; "?view=sitelist" shows (and prints) just its site list.
  const baseKind = docKind(p);
  const withSiteList = includesSiteList(p);
  const withRateCard = includesRateCard(p);
  const view = params.get('view');
  const shownKind = baseKind === 'proposal' && view === 'sitelist' && withSiteList ? 'sitelist' : baseKind;
  const isProposal = shownKind === 'proposal';
  const isRateCard = shownKind === 'ratecard';
  const partOfProposal = shownKind !== baseKind;
  /** This page showing one part of the proposal (or the whole proposal again). */
  const partUrl = (v: 'sitelist' | null, print = false) => {
    if (typeof window === 'undefined') return '#';
    const u = new URL(window.location.href);
    u.searchParams.delete('print');
    u.searchParams.delete('preview');
    if (v) u.searchParams.set('view', v);
    else u.searchParams.delete('view');
    if (print) u.searchParams.set('print', '1');
    return u.toString();
  };

  /* A proposal is its presentation: built here, shown slide by slide, and that same file downloaded. (A site list prints as a PDF.) */
  const [deck, setDeck] = useState<{ blob: Blob; fileName: string; slides: PreviewSlide[] } | null>(null);
  const [deckState, setDeckState] = useState<'idle' | 'building' | 'ready' | 'failed'>('idle');
  const dataReady = live.status === 'ready' || live.status === 'offline';
  useEffect(() => {
    if (!isProposal || !dataReady || deckState !== 'idle') return;
    setDeckState('building');
    (async () => {
      try {
        const { buildDeck } = await import('@/lib/portal/deck');
        setDeck(await buildDeck(sharedCampaign(p), sharedSender(p), catalogue, { link: window.location.href.replace(/[?&](print|preview)=1/g, ''), seed: p.id }));
        setDeckState('ready');
      } catch {
        setDeckState('failed');
      }
    })();
  }, [isProposal, dataReady, deckState, p, catalogue]);
  /* A rate card downloads as its Excel file. */
  const [excelBusy, setExcelBusy] = useState(false);
  const downloadExcel = async () => {
    setExcelBusy(true);
    try {
      const { downloadRateCard } = await import('@/lib/portal/rateCardExcel');
      await downloadRateCard(sharedCampaign(p), sharedSender(p));
    } finally {
      setExcelBusy(false);
    }
  };
  const downloadPowerPoint = async () => {
    if (!deck) return;
    const { saveBlob } = await import('@/lib/portal/deck');
    saveBlob(deck.blob, deck.fileName);
  };

  const has = (key: string) => current.has(key);
  const addItem = (item: NewCampaignItem) => setEdits((e) => (e.items.some((x) => itemKey(x) === itemKey(item)) ? e : { ...e, items: [...e.items, item] }));
  const removeItem = (key: string) => setEdits((e) => ({ ...e, items: e.items.filter((x) => itemKey(x) !== key) }));
  const putBack = (item: CampaignItem) => addItem(strip(item));

  useEffect(() => {
    if (params.get('print') !== '1') return;
    const t = setTimeout(() => window.print(), 900);
    return () => clearTimeout(t);
  }, [params]);

  // Read after mount so the server and browser render the same links.
  const [link, setLink] = useState('');
  useEffect(() => setLink(window.location.href.replace(/&print=1$/, '')), []);

  /* Group what's in the proposal (and what was taken out) by mall. */
  type Line = { item: CampaignItem; screen: BookedScreen; photo: string | null; removed: boolean };
  const groups = new Map<string, { entry: MallEntry | undefined; title: string; lines: Line[] }>();
  const photoFor = (item: CampaignItem, entry: MallEntry | undefined): string | null => {
    const row = entry ? rowsOf(entry).find((r) => r.key === item.id) : undefined;
    if (row) return row.photo;
    if (item.kind === 'package') {
      const pkg = packagePhotos(item.code).find((x) => isCleared(x));
      if (pkg) return pkg.src;
    }
    return entry ? entryPhoto(entry, true) : null;
  };
  const place = (list: readonly CampaignItem[], booked: readonly BookedScreen[], isRemoved: boolean) =>
    list.forEach((item) => {
      const k = entryKeyFor(item, entries) ?? 'other';
      const entry = byKey.get(k);
      const g = groups.get(k) ?? { entry, title: entry?.name ?? booked.find((s) => s.itemId === item.id)?.mallName ?? 'Other', lines: [] };
      for (const screen of booked.filter((s) => s.itemId === item.id)) g.lines.push({ item, screen, photo: photoFor(item, entry), removed: isRemoved });
      groups.set(k, g);
    });
  place(items, screens, false);
  if (editable) place(removed, removedScreens, true);

  /* Explore other malls. */
  const [query, setQuery] = useState('');
  const [showAll, setShowAll] = useState(false);
  const exploreRef = useRef<HTMLElement>(null);
  const q = query.trim().toLowerCase();
  const exploreList = q
    ? entries.filter((e) => `${e.name} ${e.area} ${e.screens.map((s) => s.title).join(' ')} ${e.packages.map((x) => x.format).join(' ')}`.toLowerCase().includes(q))
    : entries;
  const shownExplore = showAll || q ? exploreList : exploreList.slice(0, 6);
  const exploreMall = (name: string) => {
    setQuery(name);
    exploreRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  /* Emails. */
  const mail = (subject: string, body: string) =>
    p.from ? `mailto:${p.from.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}` : undefined;
  const describe = (list: readonly CampaignItem[], booked: readonly BookedScreen[]) =>
    list.flatMap((i) => booked.filter((s) => s.itemId === i.id).map((s) => `- ${s.mallName} · ${s.title}${s.qty > 1 ? ` × ${s.qty}` : ''} (${res(s)})`));
  const changesLink = changed
    ? proposalUrl({ ...p, items, start: edits.start, end: edits.end, status: 'changes', at: new Date().toISOString() })
    : '';
  const changesBody = [
    `Hi ${first},`,
    '',
    `We'd like some changes to ${p.name}:`,
    ...(added.length ? ['', 'Please add:', ...describe(added, screens)] : []),
    ...(removed.length ? ['', 'Please remove:', ...describe(removed, removedScreens)] : []),
    ...(datesChanged ? ['', `New dates: ${formatRange(edits.start, edits.end)} (was ${formatRange(p.start, p.end)})`] : []),
    '',
    'The updated proposal, with every screen and artwork size:',
    changesLink,
    '',
    'Thanks',
  ].join('\n');

  /* Sending changes to the server (short links). */
  const [changeNote, setChangeNote] = useState('');
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sentChanges, setSentChanges] = useState(false);
  /** Which answer the client is giving at the end of the page: changes or decline (approve opens its own dialog). */
  const [choice, setChoice] = useState<'changes' | 'decline' | null>(null);
  const [declineReason, setDeclineReason] = useState('');
  // Remembered in this browser: the page reloads after sending, and the server only knows "changes sent".
  const declinedKey = `malls-specs:declined:${p.id}`;
  const [declined, setDeclinedState] = useState(() => {
    try {
      return p.status === 'changes' && sessionStorage.getItem(declinedKey) === '1';
    } catch {
      return false;
    }
  });
  const setDeclined = (v: boolean) => {
    setDeclinedState(v);
    try {
      if (v) sessionStorage.setItem(declinedKey, '1');
      else sessionStorage.removeItem(declinedKey);
    } catch {
      /* private window: the banner just says the message was sent */
    }
  };
  /** The whole list stays as it is; the note goes to the salesperson, who updates the proposal. */
  async function askForChanges(decline = false) {
    if (!shareKey) return;
    if (!decline && !changeNote.trim()) return;
    if (decline && !declineReason) return;
    setSending(true);
    setSendError(null);
    try {
      const note = decline ? declineNote(declineReason, changeNote.trim()) : changeNote.trim();
      await api.sendProposalChanges(p.id, shareKey, { start: p.start, end: p.end, note, name: '' });
      setSentChanges(true);
      setDeclined(decline);
      setChoice(null);
      setChangeNote('');
      reload?.();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
      setSendError(e instanceof Error ? e.message : `We couldn’t send that just now. Try again, or email ${first}.`);
    } finally {
      setSending(false);
    }
  }

  async function sendChanges() {
    if (!shareKey) return;
    setSending(true);
    setSendError(null);
    try {
      await api.sendProposalChanges(p.id, shareKey, { items: edits.items, start: edits.start, end: edits.end, note: changeNote.trim(), name: '' });
      setSentChanges(true);
      setChangeNote('');
      resetEdits();
      reload?.();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
      setSendError(e instanceof Error ? e.message : `We couldn’t send that just now. Try again, or email ${first}.`);
    } finally {
      setSending(false);
    }
  }

  /* Sales opening a link the client sent back: apply it to the campaign. */
  const { user } = usePortalUser();
  const state = usePortalState();
  const ownCampaign = user?.role === 'sales' ? state.campaigns.find((c) => c.id === p.id) : undefined;
  const [applied, setApplied] = useState(false);

  return (
    <div className="min-h-screen bg-bg-subtle print:bg-bg">
      {/* On paper (the PDF) the header is white with the navy logo, so it shows even when the browser leaves out background colours. */}
      <header className="bg-brand-surface text-brand-on-surface print:border-b print:border-border print:bg-white print:text-fg">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 px-4 py-5 sm:px-8">
          <Image src={withBasePath('/brand/logo-white.svg')} alt="Primedia Malls" width={140} height={29} className="h-[26px] w-auto print:hidden" priority />
          <Image src={withBasePath('/brand/logo-navy.svg')} alt="" aria-hidden="true" width={140} height={29} className="hidden h-[26px] w-auto print:block" />
          <div className="flex items-center gap-3">
            <span className="text-body-sm text-brand-on-surface-muted print:text-fg-muted">Sent {formatDate(p.at.slice(0, 10))}</span>
            {partOfProposal ? (
              <a href={partUrl(null)} className="flex h-10 items-center rounded-full border border-white/25 px-4 text-body-sm font-semibold hover:bg-white/10 print:hidden">← The proposal</a>
            ) : null}
          </div>
        </div>
      </header>

      {ownCampaign && p.status === 'changes' ? (
        <div className="border-b border-border bg-accent-subtle print:hidden">
          <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3 sm:px-8">
            <p className="text-body-sm text-fg">{applied ? 'Applied. The campaign now matches what the client sent.' : `The client sent changes to “${ownCampaign.name}”.`}</p>
            {applied ? (
              <a href={withBasePath(`/portal/campaign?id=${ownCampaign.id}`)} className="text-body-sm font-semibold text-accent hover:underline">Open the proposal →</a>
            ) : (
              <button
                type="button"
                className={`${btnSmall} border-accent bg-accent text-fg-on-accent`}
                onClick={() => {
                  portal.applyClientChanges(ownCampaign.id, { items: p.items.map(strip), start: p.start, end: p.end }, 'Applied the changes the client sent from their booking page.');
                  setApplied(true);
                }}
              >
                Apply to the campaign
              </button>
            )}
          </div>
        </div>
      ) : null}

      {!approved && (sentChanges || changesPending) ? (
        <div className="border-b border-border bg-accent-subtle print:hidden" role="status">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-8">
            <p className="text-body-md text-fg">
              {declined ? (
                <><strong>You declined this {w.noun}.</strong> {first} has been told. If you change your mind, reply to {first} or approve it below.</>
              ) : (
                <><strong>Your message is with {first}.</strong> {sentChanges ? `They’ve been told and will update the ${w.noun}; this page always shows the latest version.` : `They’ll update the ${w.noun}; this page always shows the latest version.`}</>
              )}
            </p>
            <EmailButton href={mail(`Changes to: ${p.name}`, `Hi ${first},\n\nI've sent some changes to ${p.name} from the booking page:\n${link}\n\nThanks`)} className={btnSmall + ' border-border-strong bg-bg text-fg'} align="right">
              Also email {first}
            </EmailButton>
          </div>
        </div>
      ) : null}

      {approved ? (
        <div className="border-b border-success-fg/20 bg-success-bg" role="status">
          <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-3 px-4 py-4 sm:px-8">
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-success-fg text-body-md font-bold text-bg" aria-hidden="true">✓</span>
            <p className="text-body-md text-success-fg">
              <strong>Approved{approved.name ? ` by ${approved.name}` : ''}</strong> on {formatDate(approved.at.slice(0, 10))}. {first === 'your account manager' ? 'Primedia' : first} has been told and will confirm the booking. Next: send your artwork, one file per size below.
            </p>
          </div>
        </div>
      ) : null}

      <main className={`mx-auto flex max-w-5xl flex-col gap-10 px-4 py-8 sm:px-8 sm:py-12 print:gap-6 print:py-6 ${editable && changed ? 'pb-32 sm:pb-32' : ''}`}>
        {/* ---- Summary ---- */}
        <section className="flex flex-col gap-4">
          <span className="text-label-md font-semibold uppercase text-accent">{p.client && p.client !== 'No client yet' ? `Prepared for ${p.client}` : `Primedia Malls ${w.noun}`}</span>
          <h1 className="text-display-xl text-fg">{p.name}</h1>
          <div className="flex flex-wrap items-center gap-3 text-body-lg text-fg-muted">
            <span>{formatRange(edits.start, edits.end)}{flight ? ` · ${flight} days` : ''}</span>
            <span className={`rounded-full px-3 py-1 text-body-sm font-semibold ${status.tone}`}>{status.text}</span>
          </div>
          {editingLines ? <DatesEditor start={edits.start} end={edits.end} onChange={(start, end) => setEdits((e) => ({ ...e, start, end }))} /> : null}
          {p.objective ? <p className="max-w-prose text-body-md text-fg">{p.objective}</p> : null}
          <dl className="mt-2 grid grid-cols-3 gap-6 border-t border-border pt-5 sm:max-w-xl">
            <div><dt className="text-body-sm text-fg-muted">Malls</dt><dd className="text-display-md text-fg">{[...groups.values()].filter((g) => g.lines.some((l) => !l.removed)).length}</dd></div>
            <div><dt className="text-body-sm text-fg-muted">{lines.some((l) => l.screen.site) ? 'Sites' : 'Screens'}</dt><dd className="text-display-md text-fg">{total}</dd></div>
            {isRateCard ? (
              <div><dt className="text-body-sm text-fg-muted">Total</dt><dd className="text-display-md text-fg">{hasRates(p) ? rand(p.rateCard?.vat ? rateTotals(p).total : rateTotals(p).net) : '—'}</dd></div>
            ) : isProposal ? (
              <div><dt className="text-body-sm text-fg-muted">Screen sizes</dt><dd className="text-display-md text-fg">{sizes.length + unknown}</dd></div>
            ) : (
              <div><dt className="text-body-sm text-fg-muted">Creatives</dt><dd className="text-display-md text-fg">{creatives.length}</dd></div>
            )}
          </dl>
          {editable ? (
            <p className="text-body-sm text-fg-muted print:hidden">
              Please check the {w.noun} below and approve it, or tell {first} what to change.
            </p>
          ) : null}
        </section>

        {/* ---- Every download in one place, at the top ---- */}
        <Downloads
          powerPoint={isProposal ? { ready: Boolean(deck), failed: deckState === 'failed', onClick: () => void downloadPowerPoint() } : null}
          siteList={isProposal ? (withSiteList ? () => window.open(partUrl('sitelist', true), '_blank', 'noopener') : null) : isRateCard ? null : () => window.print()}
          rateCard={(isRateCard || (isProposal && withRateCard)) ? { busy: excelBusy, priced: hasRates(p), onClick: () => void downloadExcel() } : null}
          creatives={(!isProposal && !isRateCard) || (isProposal && withSiteList) ? creatives : []}
          supply={(!isProposal && !isRateCard) || (isProposal && withSiteList) ? (
            <div className="flex flex-col gap-1">
              <h2 className="text-display-sm text-fg">What you need to supply</h2>
              <p className="max-w-prose text-body-md text-fg">{creativeSummary(creatives, unitWord, 'client')}</p>
              <p className="text-body-sm text-fg-muted">
                One video or still per creative{edits.start ? `, before ${formatDate(edits.start)}` : ''}, built in its After Effects template (below); the spec sheet has the file types and safe areas.
                The approval covers the whole list ({lines.length} {lines.length === 1 ? unitWord : `${unitWord}s`}).
              </p>
            </div>
          ) : null}
        />

        {/* ---- A proposal: its presentation, slide by slide ---- */}
        {isProposal && deckState !== 'failed' ? (
          <section className="flex flex-col gap-4" aria-labelledby="deck-title">
            <h2 id="deck-title" className="sr-only">The proposal</h2>
            {deck ? <DeckPreview slides={deck.slides} /> : (
              <p className="rounded-3xl bg-bg p-8 text-center text-body-md text-fg-muted" role="status">Preparing your proposal…</p>
            )}
          </section>
        ) : null}

        {/* ---- The client's brand on the screens ---- */}
        {isProposal && p.mockups?.length ? (
          <section className="flex flex-col gap-4" aria-labelledby="mockups-title">
            <div className="flex flex-col gap-1">
              <h2 id="mockups-title" className="text-display-sm text-fg">Your brand in the mall</h2>
              <p className="max-w-prose text-body-md text-fg-muted">Mock-ups of your campaign on the screens we propose. Illustrative: the final artwork comes from you or your agency.</p>
            </div>
            <MockupGallery mockups={p.mockups} />
          </section>
        ) : null}

        {/* ---- A proposal whose presentation couldn't be built: the screens, mall by mall ---- */}
        {isProposal && deckState === 'failed' ? (
          <section className="flex flex-col gap-4" aria-labelledby="proposed-title">
            <div className="flex flex-col gap-1">
              <h2 id="proposed-title" className="text-display-sm text-fg">The screens we propose</h2>
              <p className="max-w-prose text-body-md text-fg-muted">{total} {total === 1 ? 'screen' : 'screens'} in {[...groups.values()].filter((g) => g.lines.some((l) => !l.removed)).length} malls, {formatRange(edits.start, edits.end)}. Media is subject to availability until booked.</p>
            </div>
            {groups.size ? (
              <ul className="flex flex-col gap-4">
                {[...groups.entries()].map(([key, g]) => {
                  const facts = mallFacts(g.entry?.deck);
                  const hero = g.entry ? entryPhoto(g.entry, true) : null;
                  return (
                    <li key={key} className="flex flex-col gap-4 rounded-3xl bg-bg p-4 sm:p-5 print:break-inside-avoid">
                      <div className="flex gap-4">
                        {hero ? <Zoomable src={hero} title={g.title} detail={g.entry?.area} className="h-20 w-28 shrink-0 rounded-2xl" /> : null}
                        <div className="flex min-w-0 flex-col gap-1.5">
                          <h3 className="text-body-lg font-semibold text-fg">{g.title}</h3>
                          {g.entry?.area ? <span className="text-body-sm text-fg-muted">{g.entry.area}</span> : null}
                          {facts.length ? <Facts facts={facts} max={4} /> : null}
                        </div>
                      </div>
                      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {g.lines.filter((l) => !l.removed).map((l, i) => (
                          <li key={`${l.item.id}-${i}`} className="flex items-center gap-3 rounded-2xl bg-bg-subtle p-2.5">
                            {l.photo ? <Zoomable src={l.photo} title={`${g.title} · ${l.screen.title}`} className="h-14 w-20 shrink-0 rounded-xl" /> : <span className="flex h-14 w-20 shrink-0 items-center justify-center rounded-xl bg-bg-muted"><Shape w={l.screen.width} h={l.screen.height} /></span>}
                            <span className="flex min-w-0 flex-col">
                              <span className="truncate text-body-sm font-semibold text-fg">{l.screen.title}{l.screen.qty > 1 ? ` × ${l.screen.qty}` : ''}</span>
                              <span className="truncate text-body-sm text-fg-muted">{[l.screen.orientation, res(l.screen)].filter(Boolean).join(' · ')}</span>
                            </span>
                          </li>
                        ))}
                      </ul>
                    </li>
                  );
                })}
              </ul>
            ) : <p className="rounded-3xl border border-dashed border-border-strong p-6 text-center text-body-md text-fg-muted">No screens yet.</p>}
          </section>
        ) : null}

        {/* ---- A rate card: the prices ---- */}
        {isRateCard ? (
          hasRates(p) ? <Investment p={p} title="Rate card" /> : (
            <p className="rounded-3xl bg-bg p-8 text-center text-body-md text-fg-muted">The prices aren’t on this rate card yet. {first} will send them shortly.</p>
          )
        ) : null}

        {/* ---- A proposal's rate card: the prices, to download in Excel ---- */}
        {isProposal && withRateCard ? (
          <section className="flex flex-col gap-3" aria-label="Rate card">
            {hasRates(p) ? <Investment p={p} title="Rate card" /> : <p className="rounded-3xl bg-bg p-6 text-center text-body-md text-fg-muted">The prices aren’t on the rate card yet. {first} will send them shortly.</p>}
          </section>
        ) : null}

        {/* ---- A site list (or a proposal's site list): what to supply, grouped by creative ---- */}
        {(!isProposal && !isRateCard) || (isProposal && withSiteList) ? (
        <section className="flex flex-col gap-4" aria-labelledby="supply-title">
          <h2 id="supply-title" className="text-display-sm text-fg">Site list</h2>
          {lines.length ? <CreativeGroups groups={creatives} start={edits.start} end={edits.end} audience="client" hideFiles /> : <p className="rounded-3xl border border-dashed border-border-strong p-6 text-center text-body-md text-fg-muted">No sites yet.</p>}
        </section>
        ) : null}

        {/* ---- A site list's malls: pictures and who shops there (a proposal shows them with its screens) ---- */}
        {groups.size && !isProposal && !isRateCard ? (
          <section className="flex flex-col gap-4 print:hidden" aria-labelledby="malls-title">
            <h2 id="malls-title" className="text-display-sm text-fg">The malls</h2>
            <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {[...groups.entries()].map(([key, g]) => {
                const facts = mallFacts(g.entry?.deck);
                const hero = g.entry ? entryPhoto(g.entry, true) : null;
                return (
                  <li key={key} className="flex gap-4 rounded-3xl bg-bg p-4">
                    {hero ? <Zoomable src={hero} title={g.title} detail={g.entry?.area} className="h-20 w-28 shrink-0 rounded-2xl" /> : null}
                    <div className="flex min-w-0 flex-col gap-1.5">
                      <h3 className="text-body-md font-semibold text-fg">{g.title} <span className="font-normal text-fg-muted">· {g.lines.length} {g.lines.length === 1 ? 'line' : 'lines'}</span></h3>
                      {g.entry?.area ? <span className="text-body-sm text-fg-muted">{g.entry.area}</span> : null}
                      {facts.length ? <Facts facts={facts} max={4} /> : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}


        {/* ---- Approve, or send changes ---- */}
        <section className={`flex flex-col gap-4 rounded-3xl p-5 sm:p-6 print:hidden ${changed ? 'border-2 border-accent bg-bg' : 'bg-bg'}`} aria-labelledby="decide-title">
          {changed ? (
            <>
              <h2 id="decide-title" className="text-body-lg font-semibold text-fg">Your changes</h2>
              <ul className="flex flex-col gap-1 text-body-md text-fg">
                {added.length ? <li>Add {added.length} {added.length === 1 ? 'item' : 'items'}: {describe(added, screens).map((x) => x.slice(2)).join('; ')}</li> : null}
                {removed.length ? <li>Remove {removed.length} {removed.length === 1 ? 'item' : 'items'}: {describe(removed, removedScreens).map((x) => x.slice(2)).join('; ')}</li> : null}
                {datesChanged ? <li>New dates: {formatRange(edits.start, edits.end)} (was {formatRange(p.start, p.end)})</li> : null}
              </ul>
              {shareKey ? (
                <>
                  <label className="flex flex-col gap-1.5">
                    <span className="text-label-md font-semibold uppercase text-fg-muted">A note for {first} <span className="normal-case tracking-normal text-fg-subtle">(optional)</span></span>
                    <textarea rows={2} value={changeNote} onChange={(e) => setChangeNote(e.target.value)} className="w-full rounded-xl border border-border-strong bg-bg px-3 py-2.5 text-body-md text-fg outline-none focus:border-border-focus" />
                  </label>
                  {sendError ? <p role="alert" className="text-body-sm text-danger-fg">{sendError}</p> : null}
                  <div className="flex flex-wrap gap-2">
                    <button type="button" disabled={sending} onClick={() => void sendChanges()} className={btnPrimary}>{sending ? 'Sending…' : `Send changes to ${first}`}</button>
                    <button type="button" onClick={resetEdits} className={btnSecondary}>Undo all changes</button>
                  </div>
                  <p className="text-body-sm text-fg-muted">{first} sees your changes straight away and updates the proposal.</p>
                </>
              ) : (
                <>
                  <p className="text-body-sm text-fg-muted">Sending opens an email to {first} with these changes and a link to the updated proposal.</p>
                  <div className="flex flex-wrap gap-2">
                    <EmailButton href={mail(`Changes to: ${p.name}`, changesBody)} className={btnPrimary}>Send changes to {first}</EmailButton>
                    <button type="button" onClick={resetEdits} className={btnSecondary}>Undo all changes</button>
                  </div>
                </>
              )}
            </>
          ) : (
            <>
              <h2 id="decide-title" className="text-body-lg font-semibold text-fg">{editable ? `Your decision on the ${w.noun}` : 'Questions about your booking?'}</h2>
              <p className="text-body-md text-fg-muted">
                {editable ? `Approve it as it stands, ask ${first} for changes, or decline it.` : `${p.from?.name.split(' ')[0] ?? 'Your account manager'} is your contact for artwork and anything else.`}
              </p>
              {editable ? (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" role="group" aria-label="Your decision">
                  <button type="button" onClick={() => setApproving(true)} className="flex flex-col items-start gap-0.5 rounded-2xl bg-accent px-5 py-4 text-left text-fg-on-accent hover:bg-accent-hover">
                    <span className="text-body-md font-semibold">✓ {w.approve}</span>
                    <span className="text-body-sm opacity-80">Everything is right</span>
                  </button>
                  <button type="button" aria-expanded={choice === 'changes'} onClick={() => setChoice(choice === 'changes' ? null : 'changes')} className={`flex flex-col items-start gap-0.5 rounded-2xl border-2 px-5 py-4 text-left ${choice === 'changes' ? 'border-accent bg-accent-subtle' : 'border-border-strong hover:border-fg'}`}>
                    <span className="text-body-md font-semibold text-fg">✎ Ask for changes</span>
                    <span className="text-body-sm text-fg-muted">Tell {first} what to change</span>
                  </button>
                  <button type="button" aria-expanded={choice === 'decline'} onClick={() => setChoice(choice === 'decline' ? null : 'decline')} className={`flex flex-col items-start gap-0.5 rounded-2xl border-2 px-5 py-4 text-left ${choice === 'decline' ? 'border-danger-fg bg-danger-bg' : 'border-border-strong hover:border-danger-fg'}`}>
                    <span className="text-body-md font-semibold text-fg">✕ Decline</span>
                    <span className="text-body-sm text-fg-muted">Not going ahead</span>
                  </button>
                </div>
              ) : null}
              {editable && choice === 'changes' ? (
                <div className="flex flex-col gap-2">
                  {shareKey ? (
                    <>
                      <label className="flex flex-col gap-1.5">
                        <span className="text-label-md font-semibold uppercase text-fg-muted">What should change?</span>
                        <textarea rows={3} value={changeNote} onChange={(e) => setChangeNote(e.target.value)} placeholder="e.g. Please take out the Menlyn sites and add two at Canal Walk." className="w-full rounded-xl border border-border-strong bg-bg px-3 py-2.5 text-body-md text-fg outline-none focus:border-border-focus" />
                      </label>
                      <p className="text-body-sm text-fg-muted">Or change the list itself above: remove lines, add screens or move the dates, then send.</p>
                      {sendError ? <p role="alert" className="text-body-sm text-danger-fg">{sendError}</p> : null}
                      <button type="button" disabled={sending || !changeNote.trim()} onClick={() => void askForChanges()} className={`${btnPrimary} self-start disabled:opacity-50`}>
                        {sending ? 'Sending…' : `Send to ${first}`}
                      </button>
                    </>
                  ) : (
                    <EmailButton href={mail(`Changes to: ${p.name}`, `Hi ${first},\n\nPlease change the following on ${p.name}:\n\n\n${link}`)} className={`${btnPrimary} self-start`}>Email {first} the changes</EmailButton>
                  )}
                </div>
              ) : null}
              {editable && choice === 'decline' ? (
                <div className="flex flex-col gap-3">
                  <fieldset className="flex flex-col gap-2">
                    <legend className="mb-2 text-label-md font-semibold uppercase text-fg-muted">Why are you declining?</legend>
                    <div className="flex flex-wrap gap-2">
                      {DECLINE_REASONS.map((r) => (
                        <button key={r} type="button" aria-pressed={declineReason === r} onClick={() => setDeclineReason(r)} className={`inline-flex h-10 items-center rounded-full border px-4 text-body-sm font-semibold ${declineReason === r ? 'border-fg bg-fg text-bg' : 'border-border-strong text-fg hover:border-fg'}`}>
                          {r}
                        </button>
                      ))}
                    </div>
                  </fieldset>
                  <label className="flex flex-col gap-1.5">
                    <span className="text-label-md font-semibold uppercase text-fg-muted">Anything to add? <span className="normal-case tracking-normal text-fg-subtle">(optional)</span></span>
                    <textarea rows={2} value={changeNote} onChange={(e) => setChangeNote(e.target.value)} className="w-full rounded-xl border border-border-strong bg-bg px-3 py-2.5 text-body-md text-fg outline-none focus:border-border-focus" />
                  </label>
                  {sendError ? <p role="alert" className="text-body-sm text-danger-fg">{sendError}</p> : null}
                  {shareKey ? (
                    <button type="button" disabled={sending || !declineReason} onClick={() => void askForChanges(true)} className="inline-flex h-11 items-center self-start rounded-full bg-danger-fg px-5 text-body-sm font-semibold text-bg hover:opacity-90 disabled:opacity-50">
                      {sending ? 'Sending…' : `Decline the ${w.noun}`}
                    </button>
                  ) : (
                    <EmailButton href={mail(`Declined: ${p.name}`, `Hi ${first},\n\nWe won't go ahead with ${p.name}.\nReason: ${declineReason || '-'}\n${changeNote}\n\n${link}`)} className={`${btnPrimary} self-start`}>Email {first}</EmailButton>
                  )}
                </div>
              ) : null}
              <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4 text-body-sm text-fg-muted">
                <span>Not sure yet?</span>
                <EmailButton href={mail(`Question about: ${p.name}`, `Hi ${first},\n\n\n\n${link}`)} className="font-semibold text-accent hover:underline">
                  Ask {first} a question
                </EmailButton>
              </div>
            </>
          )}
        </section>

        {editable && changed ? (
          <div className="fixed inset-x-0 bottom-0 z-sticky border-t border-border bg-bg/95 backdrop-blur print:hidden">
            <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3 sm:px-8">
              <span className="min-w-0 flex-1 truncate text-body-sm text-fg-muted sm:flex-none">You have changes that aren’t sent yet.</span>
              <div className="flex shrink-0 justify-end gap-2">
                <button type="button" onClick={resetEdits} className={`${btnSecondary} hidden sm:inline-flex`}>Undo</button>
                {shareKey ? (
                  <button type="button" onClick={() => document.getElementById('decide-title')?.scrollIntoView({ behavior: 'smooth', block: 'center' })} className={`${btnPrimary} flex-1 justify-center sm:flex-none`}>Review and send changes</button>
                ) : (
                  <EmailButton up align="right" href={mail(`Changes to: ${p.name}`, changesBody)} className={`${btnPrimary} justify-center`}>Send changes to {first}</EmailButton>
                )}
              </div>
            </div>
          </div>
        ) : null}

        {approving ? (
          <ApproveDialog
            p={p}
            shareKey={shareKey}
            total={total}
            malls={[...groups.values()].filter((g) => g.lines.some((l) => !l.removed)).length}
            sizes={sizes.map((z) => `${z.width} × ${z.height}`)}
            start={edits.start}
            end={edits.end}
            first={first}
            fallback={mail(`Approved: ${p.name}`, `Hi ${first},\n\nWe approve the booking for ${p.name} (${formatRange(p.start, p.end)}), ${total} screens.\n\n${link}\n\nThanks`)}
            onClose={() => setApproving(false)}
            onApproved={(a) => {
              rememberApproval(a);
              setApproving(false);
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          />
        ) : null}

        <footer className="flex flex-col gap-1 border-t border-border pt-6 text-body-sm">
          {p.from ? (
            <>
              <span className="font-semibold text-fg">{p.from.name}</span>
              <span className="text-fg-muted">{p.from.title}</span>
              <span className="select-all text-fg-muted">{p.from.email}</span>
            </>
          ) : null}
          <p className="mt-3 text-fg-subtle">Subject to availability; sites and individual screens are confirmed on booking. Shopper figures are from Primedia’s mall research.</p>
        </footer>
      </main>
    </div>
  );
}

function ApproveDialog({ p, shareKey, total, malls, sizes, start, end, first, fallback, onClose, onApproved }: {
  p: SharedProposal;
  shareKey?: string;
  total: number;
  malls: number;
  sizes: readonly string[];
  start: string | null;
  end: string | null;
  first: string;
  fallback: string | undefined;
  onClose: () => void;
  onApproved: (a: Approved) => void;
}) {
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field = 'w-full rounded-xl border border-border-strong bg-bg px-3 text-body-md text-fg outline-none focus:border-border-focus';

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function approve() {
    setBusy(true);
    setError(null);
    try {
      const { approval } = await api.approveProposal(p.id, { name: name.trim(), note: note.trim(), screens: total, k: shareKey });
      onApproved({ name: approval.name, at: approval.at });
    } catch {
      setError(`We couldn’t record it just now. Approve by email instead and ${first} will take it from there.`);
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-modal flex items-end justify-center bg-[rgba(6,12,28,0.55)] p-0 sm:items-center sm:p-6 print:hidden" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="approve-title"
        className="flex w-full max-w-lg flex-col gap-4 rounded-t-3xl bg-bg p-6 shadow-3 sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="approve-title" className="text-display-sm text-fg">Approve {p.name}?</h2>
        <dl className="grid grid-cols-3 gap-3 rounded-2xl bg-bg-subtle p-4 text-body-sm">
          <div><dt className="text-fg-muted">Screens</dt><dd className="text-body-lg font-semibold text-fg">{total}</dd></div>
          <div><dt className="text-fg-muted">Malls</dt><dd className="text-body-lg font-semibold text-fg">{malls}</dd></div>
          <div><dt className="text-fg-muted">Dates</dt><dd className="font-semibold text-fg">{formatRange(start, end)}</dd></div>
          {sizes.length ? <div className="col-span-3"><dt className="text-fg-muted">Artwork sizes</dt><dd className="font-semibold tabular-nums text-fg">{sizes.join(' · ')}</dd></div> : null}
        </dl>
        <label className="flex flex-col gap-1.5">
          <span className="text-label-md font-semibold uppercase text-fg-muted">Your name <span className="normal-case tracking-normal text-fg-subtle">(optional)</span></span>
          <input autoFocus className={`${field} h-11`} value={name} onChange={(e) => setName(e.target.value)} placeholder="So Primedia knows who approved" autoComplete="name" />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-label-md font-semibold uppercase text-fg-muted">Note <span className="normal-case tracking-normal text-fg-subtle">(optional)</span></span>
          <textarea rows={2} className={`${field} py-2`} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Anything for your account manager" />
        </label>
        <p className="text-body-sm text-fg-muted">{first === 'your account manager' ? 'Primedia' : first} is told straight away and confirms the booking. Screens are subject to availability until then.</p>
        {error ? (
          <div className="flex flex-col gap-2 rounded-xl bg-warning-bg p-3 text-body-sm text-warning-fg">
            <span>{error}</span>
            {fallback ? <div className="self-start"><EmailButton href={fallback} className="font-semibold underline">Approve by email</EmailButton></div> : null}
          </div>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={busy} onClick={() => void approve()} className={`${btnPrimary} flex-1 justify-center disabled:opacity-60 sm:flex-none`}>
            {busy ? 'Approving…' : 'Approve'}
          </button>
          <button type="button" onClick={onClose} className={btnSecondary}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

function DatesEditor({ start, end, onChange }: { start: string | null; end: string | null; onChange: (start: string | null, end: string | null) => void }) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="inline-flex h-10 items-center self-start rounded-full border border-border-strong px-4 text-body-sm font-semibold text-fg hover:border-fg print:hidden">
        Change the dates
      </button>
    );
  }
  const field = 'h-10 rounded-lg border border-border-strong bg-bg px-3 text-body-md text-fg outline-none focus:border-border-focus';
  return (
    <div className="flex flex-wrap items-end gap-3 print:hidden">
      <label className="flex flex-col gap-1">
        <span className="text-label-md font-semibold uppercase text-fg-muted">Starts</span>
        <input type="date" className={field} value={start ?? ''} onChange={(e) => onChange(e.target.value || null, end)} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-label-md font-semibold uppercase text-fg-muted">Ends</span>
        <input type="date" className={field} value={end ?? ''} min={start ?? undefined} onChange={(e) => onChange(start, e.target.value || null)} />
      </label>
      <button type="button" onClick={() => setOpen(false)} className="h-10 text-body-sm font-semibold text-fg-muted hover:text-fg">Done</button>
    </div>
  );
}

function LinkProblem({ title, text }: { title: string; text: string }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-bg-subtle p-6 text-center">
      <div className="flex max-w-md flex-col gap-3">
        <h1 className="text-display-md text-fg">{title}</h1>
        <p className="text-body-md text-fg-muted">{text}</p>
      </div>
    </div>
  );
}

/** A short link (/share?c=<id>&k=<key>): the proposal comes from the server, always the latest. */
function ServerBooking({ id, shareKey, code }: { id?: string; shareKey?: string; code?: string }) {
  const [state, setState] = useState<{ p: SharedProposal; pending: boolean; key: string } | 'loading' | string>('loading');
  const load = useCallback(() => {
    (code ? api.proposalByCode(code) : api.proposal(id ?? '', shareKey ?? '').then((r) => ({ ...r, key: shareKey ?? '' })))
      .then(({ proposal, changesPending, key }) => setState({ p: proposal, pending: changesPending, key }))
      .catch((e) => setState(e instanceof Error ? e.message : 'We couldn’t load this proposal.'));
  }, [id, shareKey, code]);
  useEffect(load, [load]);
  if (state === 'loading') {
    return <div className="flex min-h-screen items-center justify-center bg-bg-subtle"><div className="h-10 w-10 animate-spin rounded-full border-4 border-border border-t-accent" aria-label="Loading the proposal" /></div>;
  }
  if (typeof state === 'string') return <LinkProblem title="We couldn’t open this proposal" text={state} />;
  return <Booking key={state.p.at + state.p.status} p={state.p} shareKey={state.key} changesPending={state.pending} reload={load} />;
}

export function ShareView() {
  const params = useSearchParams();
  const id = params.get('c') ?? '';
  const shareKey = params.get('k') ?? '';
  const code = params.get('s') ?? '';
  if (code) return <ServerBooking code={code} />;
  if (id && shareKey) return <ServerBooking id={id} shareKey={shareKey} />;
  const packed = params.get('p') ?? '';
  const p = packed ? decodeProposal(packed) : null;
  if (!p) return <LinkProblem title="This booking link isn’t complete" text="Ask your Primedia account manager to send it again." />;
  return <Booking p={p} />;
}
