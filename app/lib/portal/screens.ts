import type { Asset, Catalogue, Specification } from '@data-model';
import { getAssets } from '@/lib/catalogue';
import { downloadUrl } from '@/lib/api';
import { mallName as publicName, packageByCode, mapIdOf } from '@/lib/insights';
import { mallPlace } from '@/lib/sites';
import { formatAspectRatio, getMalls, getScreenSize } from '@/lib/malls';
import { filesForSize, specFiles } from '@/lib/specFiles';
import type { CampaignItem } from './types';

/**
 * What a client actually books: screens, how many, and the size of artwork
 * each one needs. Packages from the proposal deck name a format ("Digi Nav
 * × 8") but not a resolution, so each format is matched to a spec on this
 * site: the mall's own spec where it has one, else the network-wide one.
 */

export interface BookedScreen {
  /** Item this screen came from. */
  readonly itemId: string;
  readonly mallName: string;
  readonly title: string;
  readonly qty: number;
  readonly width: number | null;
  readonly height: number | null;
  readonly orientation: 'Landscape' | 'Portrait' | 'Wide' | null;
  readonly ratio: string | null;
  readonly specId: string | null;
  readonly specTitle: string | null;
  readonly sheet: Asset | null;
  /** The After Effects template (.aep) to build the artwork in, when the spec has one. */
  readonly template: Asset | null;
  /** Set when the size is the format's usual size rather than this site's own spec. */
  readonly assumed: string | null;
  /** Where the units stand, from the deck. */
  readonly sites: string | null;
  /** For a line from the client's site list: its site number, row and flight dates. */
  readonly site?: { readonly siteNo: string; readonly no: number | null; readonly town: string; readonly size: string; readonly start: string | null; readonly end: string | null; readonly matched: boolean } | null;
}

/** Network-wide spec for each deck format. */
const FORMAT_SPEC: Readonly<Record<string, { specId: string; keyword: RegExp; note: string }>> = {
  'Digi Nav': { specId: 'spec-portrait-digital-engage', keyword: /digi engage|digital engage|nav/i, note: 'Usual Digi Nav size (portrait Digi Engage); confirm with Primedia' },
  'Digital Impact': { specId: 'spec-digi-impact', keyword: /digi impact|digital impact|video wall/i, note: 'Usual Digital Impact size; this mall’s may differ' },
  'Digi Icon TV': { specId: 'spec-landscape-digital-icon-mtv', keyword: /icon|mtv/i, note: 'Usual Digi Icon TV size' },
};

function orientationOf(w: number, h: number): BookedScreen['orientation'] {
  if (w / h >= 2) return 'Wide';
  return w >= h ? 'Landscape' : 'Portrait';
}

// The screen's own spec sheet and template, or its network format's (see lib/specFiles).
const sheetFor = (spec: Specification, catalogue: Catalogue): Asset | null => specFiles(spec, catalogue).sheet;
const templateFor = (spec: Specification, catalogue: Catalogue): Asset | null => specFiles(spec, catalogue).template;

export function sheetHref(sheet: Asset): string {
  return downloadUrl(sheet.storageKey);
}

function fromSpec(spec: Specification | undefined, catalogue: Catalogue) {
  const size = spec ? getScreenSize(spec) : null;
  return {
    width: size?.width ?? null,
    height: size?.height ?? null,
    orientation: size ? orientationOf(size.width, size.height) : null,
    ratio: size ? formatAspectRatio(size) : null,
    specId: spec?.id ?? null,
    sheet: spec ? sheetFor(spec, catalogue) : null,
    template: spec ? templateFor(spec, catalogue) : null,
    specTitle: spec?.title ?? null,
  };
}

/** "1080x1920" → 1080 × 1920. */
export function pixelSize(size: string | undefined): { width: number; height: number } | null {
  const m = (size ?? '').match(/^\s*(\d{2,5})\s*[x×]\s*(\d{2,5})\s*(px)?\s*$/i);
  return m ? { width: Number(m[1]), height: Number(m[2]) } : null;
}

/**
 * A site list line's own pixel size (the document's Pixel Width × Pixel
 * Height) is the artwork size, even when its matched screen says otherwise
 * (e.g. a 4K Digi Engage matched to the HD one). The files then come from
 * the screen when it's that size, else from the network format of that size.
 */
function docSize(size: string, spec: Specification | undefined, title: string, catalogue: Catalogue) {
  const px = pixelSize(size);
  if (!px) return {};
  const specSize = spec ? getScreenSize(spec) : null;
  if (specSize && specSize.width === px.width && specSize.height === px.height) return {};
  const files = filesForSize(px.width, px.height, `${spec?.title ?? ''} ${title}`, catalogue);
  return {
    width: px.width,
    height: px.height,
    orientation: orientationOf(px.width, px.height),
    ratio: formatAspectRatio(px),
    sheet: files.sheet,
    template: files.template,
    ...(spec ? {} : { specId: files.from?.id ?? null, specTitle: files.from?.title ?? null }),
  };
}

/* ---------- Which of the mall's own screens a deck package is ---------- */

const norm = (t: string) =>
  ` ${t
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/food\s*court/g, 'foodcourt')
    .replace(/promotions?/g, 'promo')
    .replace(/woolworths?/g, 'woolworth')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()} `;

/** Words in a spec title that say nothing about where the screen is. */
const GENERIC_WORDS = new Set(['digi', 'digital', 'impact', 'screen', 'screens', 'packages', 'package', 'mall', 'and', 'the', 'centre', 'video', 'wall', 'walls']);

/** How much of a spec title's place words appear in the package's site list: 0 when any are missing. */
function placeScore(spec: Specification, mallWords: ReadonlySet<string>, sites: string): number {
  const words = norm(spec.title).trim().split(' ').filter((w) => w && !GENERIC_WORDS.has(w) && !mallWords.has(w));
  if (!words.length) return 0;
  return words.every((w) => sites.includes(` ${w} `)) ? words.length : 0;
}

/**
 * The mall's own spec for a package, best evidence first:
 *  1. a screen whose name matches the package's site list ("Food Court", "Cavendish Court", "Sky"),
 *  2. a screen named for the format ("… Digi Engage", "… MTV"),
 *  3. for Digital Impact, the mall's only screen.
 * Returns undefined when the network-wide spec should be used.
 */
function ownSpecFor(pkg: { format: string; sites: string; name: string }, appMall: { name: string; specIds: readonly string[] }, catalogue: Catalogue, rule: { keyword: RegExp } | undefined): Specification | undefined {
  const specs = appMall.specIds.map((id) => catalogue.specifications[id]).filter((x): x is Specification => Boolean(x && !x.archivedAt && getScreenSize(x)));
  if (!specs.length) return undefined;
  const isImpact = pkg.format === 'Digital Impact';
  if (isImpact) {
    const mallWords = new Set(norm(appMall.name).trim().split(' '));
    const sites = norm(`${pkg.sites} ${pkg.name}`);
    const scored = specs.map((x) => ({ x, score: placeScore(x, mallWords, sites) })).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
    if (scored.length && (scored.length === 1 || scored[0].score > scored[1].score)) return scored[0].x;
  }
  const byFormat = rule ? specs.filter((x) => rule.keyword.test(x.title)) : [];
  if (byFormat.length === 1) return byFormat[0];
  if (isImpact && specs.length === 1) return specs[0];
  return undefined;
}

/** How a package's screen was decided, for the admin preview. */
export type SpecSource = 'chosen' | 'matched' | 'network' | 'none';

/** The spec a deck package uses: the admin's choice, else the mall's matching screen, else the network-wide one. */
export function resolvePackageSpec(
  pkg: { format: string; sites: string; name: string; specId?: string | null },
  appMallId: string | null | undefined,
  catalogue: Catalogue,
): { spec: Specification | undefined; source: SpecSource } {
  const chosen = pkg.specId ? catalogue.specifications[pkg.specId] : undefined;
  if (chosen) return { spec: chosen, source: 'chosen' };
  const rule = FORMAT_SPEC[pkg.format];
  const appMall = appMallId ? getMalls(catalogue).find((m) => m.id === appMallId) : undefined;
  const own = rule && appMall ? ownSpecFor(pkg, appMall, catalogue, rule) : undefined;
  if (own) return { spec: own, source: 'matched' };
  const network = rule ? catalogue.specifications[rule.specId] : undefined;
  return { spec: network, source: network ? 'network' : 'none' };
}

/** Network-wide specs, for the admin's "screen" choice. */
export const NETWORK_SPEC_IDS = Object.values(FORMAT_SPEC).map((r) => r.specId);

export function screensFor(item: CampaignItem, catalogue: Catalogue): BookedScreen[] {
  if (item.kind === 'site') {
    const spec = item.specId ? catalogue.specifications[item.specId] : undefined;
    return [
      {
        itemId: item.id,
        mallName: item.mall || mallPlace(item.appMallId)?.name || '',
        title: item.location || spec?.title || item.siteNo,
        qty: 1,
        ...fromSpec(spec, catalogue),
        ...docSize(item.size, spec, item.location, catalogue),
        assumed: null,
        sites: null,
        site: { siteNo: item.siteNo, no: item.no, town: item.town, size: item.size, start: item.start, end: item.end, matched: Boolean(spec) },
      },
    ];
  }
  if (item.kind === 'screen') {
    const spec = catalogue.specifications[item.specId];
    const mall = getMalls(catalogue).find((m) => m.id === item.appMallId);
    return [{ itemId: item.id, mallName: mallPlace(item.appMallId)?.name ?? mall?.name ?? '', title: item.title, qty: 1, ...fromSpec(spec, catalogue), assumed: null, sites: null }];
  }
  const found = packageByCode(item.code);
  if (!found) return [];
  const { mall, pkg } = found;
  const rule = FORMAT_SPEC[pkg.format];
  const { spec, source } = resolvePackageSpec(pkg, mapIdOf(mall), catalogue);
  const own = source === 'chosen' || source === 'matched' ? spec : undefined;
  return [
    {
      itemId: item.id,
      mallName: publicName(mall),
      title: own ? `${pkg.format} · ${own.title}` : pkg.format,
      qty: pkg.units ?? 1,
      ...fromSpec(spec, catalogue),
      assumed: own ? null : rule?.note ?? 'Size to be confirmed by Primedia',
      sites: pkg.sites,
    },
  ];
}

export interface ArtworkSize {
  readonly width: number;
  readonly height: number;
  readonly orientation: BookedScreen['orientation'];
  readonly ratio: string | null;
  /** Total screens needing this size. */
  readonly screens: number;
  readonly sheet: Asset | null;
  readonly specId: string | null;
  /** The one spec sheet and template for this size (empty when none). */
  readonly files: readonly SizeFiles[];
}

export interface SizeFiles {
  readonly specId: string;
  /** Where it's used, e.g. "Cresta Shopping Centre · Food Court". */
  readonly label: string;
  readonly sheet: Asset | null;
  readonly template: Asset | null;
}

/** The files themselves: two specs that share the same sheet and template are one set. */
const filesKey = (sheet: Asset | null, template: Asset | null) => `${sheet?.storageKey ?? ''}|${template?.storageKey ?? ''}`;

/**
 * One spec sheet and one After Effects template for every screen of one
 * pixel size: a creative is one file, so it gets one set. Of the specs at
 * that size, the set used by the most screens wins (a set with both a sheet
 * and a template before one without).
 */
function filesFor(screens: readonly BookedScreen[]): SizeFiles[] {
  const sets = new Map<string, { f: SizeFiles; n: number }>();
  for (const s of screens) {
    if (!s.specId || !(s.sheet || s.template)) continue;
    const key = filesKey(s.sheet, s.template);
    const cur = sets.get(key);
    if (cur) cur.n += s.qty;
    else sets.set(key, { f: { specId: s.specId, label: s.mallName, sheet: s.sheet, template: s.template }, n: s.qty });
  }
  const complete = (f: SizeFiles) => Number(Boolean(f.sheet)) + Number(Boolean(f.template));
  const best = [...sets.values()].sort((a, b) => complete(b.f) - complete(a.f) || b.n - a.n)[0];
  return best ? [best.f] : [];
}

/** The distinct artwork sizes a campaign needs, most screens first. */
export function artworkSizes(screens: readonly BookedScreen[]): { sizes: ArtworkSize[]; unknown: number } {
  const map = new Map<string, ArtworkSize>();
  const sizeScreens = new Map<string, BookedScreen[]>();
  let unknown = 0;
  for (const s of screens) {
    if (!s.width || !s.height) {
      unknown += s.qty;
      continue;
    }
    const key = `${s.width}x${s.height}`;
    const cur = map.get(key);
    const same = [...(cur ? sizeScreens.get(key) ?? [] : []), s];
    sizeScreens.set(key, same);
    map.set(key, {
      files: filesFor(same),
      width: s.width,
      height: s.height,
      orientation: s.orientation,
      ratio: s.ratio,
      screens: (cur?.screens ?? 0) + s.qty,
      sheet: cur?.sheet ?? s.sheet,
      specId: cur?.specId ?? s.specId,
    });
  }
  return { sizes: [...map.values()].sort((a, b) => b.screens - a.screens), unknown };
}

export function campaignScreens(items: readonly CampaignItem[], catalogue: Catalogue): BookedScreen[] {
  return items.flatMap((i) => screensFor(i, catalogue));
}

/**
 * The creative a client has to supply, grouped from a campaign's lines: one
 * group per artwork size (one video or still each, built in that size's
 * templates), and, for lines whose size isn't known yet, one group per kind
 * of site (from the site code, e.g. "MAPP"). Each group lists its lines so
 * the site list can be checked group by group instead of line by line.
 */
export interface CreativeGroup {
  readonly key: string;
  /** Artwork size, when known. */
  readonly width: number | null;
  readonly height: number | null;
  readonly orientation: BookedScreen['orientation'];
  readonly ratio: string | null;
  /** For groups whose size isn't known: what the sites have in common, e.g. "MAPP sites". */
  readonly kind: string | null;
  /** The one spec sheet and template for this creative (empty when none). */
  readonly files: readonly SizeFiles[];
  /** The lines this creative runs on. */
  readonly lines: readonly { readonly item: CampaignItem; readonly screen: BookedScreen }[];
  /** Screens or sites (counting units). */
  readonly count: number;
  readonly malls: number;
}

/** "WAL/MAPP/001/02" → "MAPP"; "Package BA33" → null. */
function siteKind(siteNo: string | undefined): string | null {
  const parts = (siteNo ?? '').split('/');
  return parts.length >= 3 && /^[A-Z0-9]{2,6}$/.test(parts[1]) ? parts[1] : null;
}

export function creativeGroups(items: readonly CampaignItem[], screens: readonly BookedScreen[]): CreativeGroup[] {
  const groups = new Map<string, { g: Omit<CreativeGroup, 'malls' | 'count' | 'files' | 'lines'>; lines: { item: CampaignItem; screen: BookedScreen }[] }>();
  for (const item of items) {
    for (const screen of screens.filter((x) => x.itemId === item.id)) {
      const known = Boolean(screen.width && screen.height);
      const kind = known ? null : siteKind(screen.site?.siteNo) ?? (screen.site?.size ? screen.site.size : null);
      const key = known ? `${screen.width}x${screen.height}` : `tbc:${kind ?? 'other'}`;
      const cur = groups.get(key) ?? {
        g: { key, width: known ? screen.width : null, height: known ? screen.height : null, orientation: known ? screen.orientation : null, ratio: known ? screen.ratio : null, kind: known ? null : kind },
        lines: [],
      };
      cur.lines.push({ item, screen });
      groups.set(key, cur);
    }
  }
  return [...groups.values()]
    .map(({ g, lines }) => {
      const files = g.width ? filesFor(lines.map((l) => l.screen)) : [];
      return { ...g, files, lines, count: lines.reduce((n, l) => n + l.screen.qty, 0), malls: new Set(lines.map((l) => l.screen.mallName)).size };
    })
    .sort((a, b) => Number(a.width === null) - Number(b.width === null) || b.count - a.count);
}

/** A creative group's name: "1920 × 1080 px landscape" or "MAPP sites · size to be confirmed". */
export function creativeLabel(g: Pick<CreativeGroup, 'width' | 'height' | 'orientation' | 'kind'>): string {
  if (g.width && g.height) return `${g.width} × ${g.height} px${g.orientation ? ` ${g.orientation.toLowerCase()}` : ''}`;
  return `${g.kind ? `${g.kind} sites` : 'Other sites'} · size to be confirmed`;
}
