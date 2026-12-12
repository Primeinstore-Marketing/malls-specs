/**
 * What goes on a mall's one-pager, worked out once for both the PDF (the
 * page) and the PowerPoint, so the two always match.
 *
 * Laid out like the product fact sheets (e.g. the Adlites sheet): a photo
 * panel, three headline numbers, a chart, an audience box, the media on
 * offer and a dark "why" card. The "why" card answers the questions clients
 * usually ask sales (where will we be seen, how many shoppers, do they
 * notice the screens, can you prove it), each with this mall's own numbers.
 */
import { annualVisits, compact, earnsAtLeast, isCleared, mallArea, mallName, mallPhoto, mapIdOf, profileSource, semShare, thousands, topBand } from './index';
import { getMall } from '@/lib/malls';
import { getSpecification } from '@/lib/catalogue';
import type { MallContent } from './index';
import { listOf, siteSpots, spotsLine } from './siteSpots';
import type { Spots } from './siteSpots';

export interface Point {
  readonly title: string;
  readonly text: string;
}

export interface OnePagerContent {
  readonly id: string;
  readonly name: string;
  /** "Mall fact sheet · December 2026". */
  readonly kicker: string;
  /** Under the name: where it is, its size and screens. */
  readonly intro: string;
  /** "In-mall media · Gauteng". */
  readonly eyebrow: string;
  readonly stats: readonly { readonly value: string; readonly label: string }[];
  readonly source: string;
  readonly chart: { readonly title: string; readonly bars: readonly { readonly label: string; readonly pct: number }[] } | null;
  /** Women and men (null when unknown) and up to four key figures. */
  readonly audience: { readonly female: number | null; readonly male: number | null; readonly facts: readonly { readonly value: string; readonly label: string }[] };
  /** The packages: 7, "Digi Nav screens" and where they stand. */
  readonly media: readonly { readonly count: number; readonly title: string; readonly where: string }[];
  readonly moreMedia: number;
  /** "Why this mall": the client's usual questions, answered with this mall's data. */
  readonly why: readonly Point[];
  /** What every booking gets (the same for every mall), one line each. */
  readonly promises: readonly string[];
  readonly footnote: string;
  /** The mall's photo, only when cleared for clients. */
  readonly photo: string | null;
  /** True when the mall has a photo that isn't cleared yet (sales are told why the panel is plain). */
  readonly photoPending: boolean;
}

/** From the FAQ: what happens on every booking. */
export const PROMISES = ['Live within 24 hours of artwork', 'Proof of flighting every 2 weeks', 'Free artwork changes on digital'] as const;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Words that name the mall in its site text: "Menlyn Park Mall", "Menlyn Park", "menlyn". */
function mallWords(m: MallContent): string[] {
  const bare = (s: string) => s.replace(/\b(Mall|Shopping Cent(re|er)|Regional|Junction)\b/gi, '').replace(/\s{2,}/g, ' ').trim();
  return [mallName(m), m.name, bare(mallName(m)), bare(m.name), m.id.replace(/-/g, ' ')];
}

/** The screens of one kind in a mall, and where they stand. */
interface Holding {
  format: string;
  count: number;
  places: string[];
  stores: string[];
}

/** A screen on the site's map, by the words in its title: "Digi Engage", "Mimosa MTV", "Food Court". */
const formatOfSpec = (title: string) => (/engage|\bnav\b/i.test(title) ? 'Digi Nav' : /\bmtv\b|icon/i.test(title) ? 'Digi Icon' : 'Digital Impact');

/**
 * The screens of each kind in this mall, most first. The map's screens (the
 * spec database, what sales see on the site) come first; the mall deck's
 * packages fill in what the map doesn't list one by one, like the Digi Navs.
 * So the one-pager never shows fewer screens than the map.
 */
export function mallHoldings(m: MallContent, words: readonly string[] = mallWords(m)): Holding[] {
  const out = new Map<string, Holding>();
  const add = (format: string) => {
    let h = out.get(format);
    if (!h) out.set(format, (h = { format, count: 0, places: [], stores: [] }));
    return h;
  };
  const merge = (h: Holding, spots: Spots, first = false) => {
    const join = (cur: string[], more: readonly string[]) => (first ? [...more, ...cur] : [...cur, ...more]).filter((x, i, a) => a.indexOf(x) === i);
    h.places = join(h.places, spots.places);
    h.stores = join(h.stores, spots.stores);
  };
  for (const pkg of m.packages) {
    const h = add(pkg.format);
    h.count += pkg.units ?? 1;
    merge(h, siteSpots(pkg.sites, words));
  }
  const map = getMall(mapIdOf(m));
  const specs = (map?.specIds ?? []).map((id) => getSpecification(id)).filter((x) => x && x.status === 'published' && !x.archivedAt);
  const byFormat = new Map<string, string[]>();
  for (const spec of specs) byFormat.set(formatOfSpec(spec!.title), [...(byFormat.get(formatOfSpec(spec!.title)) ?? []), spec!.title]);
  for (const [format, titles] of byFormat) {
    const h = add(format);
    // One spec can stand for a set of screens (a Digi Engage spec covers every Digi Nav), so it only ever adds.
    h.count = Math.max(h.count, titles.length);
    if (format !== 'Digital Impact') continue;
    // "Mugg & Bean Impact", "Woolworth Screen", "Fourways Food Court": the place is what's left.
    const where = titles.filter((t) => !/packages?\b/i.test(t)).map((t) => t.replace(/\b(digi(tal)?\s*)?(impact|screens?|packages?)\b/gi, '').replace(/\s{2,}/g, ' ').trim()).filter(Boolean);
    merge(h, siteSpots(where.join(', '), words), true);
  }
  return [...out.values()].filter((h) => h.count > 0).sort((a, b) => b.count - a.count);
}

function why(m: MallContent, spots: Spots, holdings: readonly Holding[]): Point[] {
  const p = m.profile;
  const out: Point[] = [];
  const count = (re: RegExp) => holdings.filter((h) => re.test(h.format)).reduce((n, h) => n + h.count, 0);
  const impactAt = holdings.find((h) => /impact/i.test(h.format));

  // "Where in the mall is busiest?" The two strongest places and stores, short enough for two lines.
  const places = spots.places.slice(0, 2);
  const stores = spots.stores.slice(0, places.length ? 2 : 3);
  out.push({
    title: 'Where shoppers see you',
    text: places.length || stores.length
      ? `${places.length ? `At ${listOf(places)}` : 'Near'}${stores.length ? `${places.length ? ', near ' : ' '}${listOf(stores)}` : ''}: where shopper routes meet.`
      : 'At anchor entrances, main walkways and escalator landings, where shopper routes meet.',
  });

  // "How many shoppers, and how do you count them?"
  const visits = annualVisits(m);
  const monthly = p?.source ? p.monthlyFootcount : null;
  const age = topBand(m);
  const who = [
    p?.female != null ? `${p.female}% women` : null,
    age ? `most aged ${age.replace('-', '–')}` : null,
  ].filter(Boolean).join(', ');
  if (visits || who) {
    out.push({
      title: 'Who you’ll reach',
      text: [monthly ? `${compact(monthly)} shoppers a month, counted at every entrance.` : visits ? `${compact(visits)} visits a year, counted at every entrance.` : null, who ? `${who.charAt(0).toUpperCase()}${who.slice(1)}.` : null].filter(Boolean).join(' '),
    });
  }

  // "Do shoppers actually look at the screens?"
  const r = m.media;
  if (r?.seenDigitalScreens != null || r?.noticeMallAds != null) {
    out.push({
      title: 'Screens that get noticed',
      text: [
        r.seenDigitalScreens != null ? `${r.seenDigitalScreens}% of shoppers here have seen ads on digital screens` : null,
        r.noticeMallAds != null ? `${r.noticeMallAds}% notice mall advertising` : null,
      ].filter(Boolean).join(', and ') + '.',
    });
  }

  // The answers that depend on the screens this mall has.
  const icons = count(/icon/i);
  const navs = count(/nav|engage/i);
  const impact = count(/impact/i);
  if (icons) out.push({ title: 'Attention you can measure', text: `We can pilot attention on the ${plural(icons, 'Digi Icon TV')} before a wider rollout.` });
  if (navs) out.push({ title: 'Every tap counted', text: `The ${plural(navs, 'Digi Nav screen')} log taps, searches and QR scans for your campaign.` });
  if (impact) out.push({ title: 'Big-screen presence', text: `${plural(impact, 'Digital Impact video wall')}${impactAt?.places.length ? ` at ${listOf(impactAt.places.slice(0, 2))}` : impactAt?.stores.length ? ` by ${listOf(impactAt.stores.slice(0, 2))}` : ''}, seen from across the mall.` });

  // Spending power, when there's room and the mall has the data.
  const earns = earnsAtLeast(m);
  const upper = semShare(m, 'upper');
  if (earns != null || upper != null) {
    out.push({ title: 'Spending power', text: [upper != null ? `${upper}% of shoppers are in SEM 8–10` : null, earns != null ? `${earns}% earn R30k+ a month` : null].filter(Boolean).join(', and ') + '.' });
  }
  return out.slice(0, 4);
}

export function onePagerContent(m: MallContent, now = new Date()): OnePagerContent {
  const p = m.profile;
  const name = mallName(m);
  const words = mallWords(m);
  const byFormat = mallHoldings(m, words);
  // Every spot in the mall, for the "where" answer: the big screens' first.
  const ordered = [...byFormat].sort((a, b) => Number(/impact/i.test(b.format)) - Number(/impact/i.test(a.format)));
  const all: Spots = {
    places: [...new Set(ordered.flatMap((h) => h.places))],
    stores: [...new Set(ordered.flatMap((h) => h.stores))],
  };
  const screens = byFormat.reduce((n, h) => n + h.count, 0);

  const visits = annualVisits(m);
  const upper = semShare(m, 'upper');
  const earns = earnsAtLeast(m);
  // The 2026 mall decks give shoppers a month; older profiles give visits a year.
  const monthly = p?.source ? p.monthlyFootcount : null;
  const stats = [
    monthly ? { value: compact(monthly), label: 'Shoppers a month' } : visits ? { value: compact(visits), label: 'Visits a year' } : null,
    upper != null ? { value: `${upper}%`, label: 'In SEM 8–10' } : null,
    earns != null ? { value: `${earns}%`, label: 'Earn R30k+ a month' } : null,
    screens ? { value: String(screens), label: screens === 1 ? 'Screen' : 'Screens' } : null,
    m.media?.seenDigitalScreens != null ? { value: `${m.media.seenDigitalScreens}%`, label: 'Have seen screen ads' } : null,
    p?.parents != null ? { value: `${p.parents}%`, label: 'Are parents' } : null,
    p?.female != null ? { value: `${p.female}%`, label: 'Women' } : null,
  ].filter((s): s is { value: string; label: string } => Boolean(s)).slice(0, 3);

  const chart = p?.sem?.length
    ? {
        title: 'Shoppers by living standard (SEM)',
        // All ten levels, 0% included, so the scale reads 1 to 10.
        bars: Array.from({ length: 10 }, (_, i) => ({ label: String(i + 1), pct: Math.round(p.sem!.find((b) => Number(b.label.match(/\d+/)?.[0]) === i + 1)?.pct ?? 0) })),
      }
    : p?.ageBands.length
      ? { title: 'Shoppers by age', bars: p.ageBands.map((b) => ({ label: b.band.replace('-', '–'), pct: Math.round(b.pct) })) }
      : null;

  const age = topBand(m);
  const language = [...(p?.languages ?? [])].sort((a, b) => b.pct - a.pct)[0];
  const audience = {
    female: p?.female ?? null,
    male: p?.male ?? null,
    facts: [
      age ? { value: age.replace('-', '–'), label: 'Largest age group' } : null,
      p?.working != null ? { value: `${p.working}%`, label: 'Working' } : null,
      p?.parents != null ? { value: `${p.parents}%`, label: 'Parents' } : null,
      p?.postMatric != null ? { value: `${p.postMatric}%`, label: 'Post-matric' } : null,
      language ? { value: `${Math.round(language.pct)}%`, label: `Speak ${language.label}` } : null,
      p?.married != null ? { value: `${p.married}%`, label: 'Married or living together' } : null,
    ].filter((f): f is { value: string; label: string } => Boolean(f)).slice(0, 4),
  };

  // One line per kind of screen, most screens first: Menlyn’s three Digital Impact packages are one line.
  const shown = byFormat.slice(0, 3);
  const photo = mallPhoto(m.id);
  const formatNames = byFormat.map((h) => h.format);
  return {
    id: m.id,
    name,
    kicker: `Mall fact sheet · ${now.toLocaleDateString('en-ZA', { month: 'long', year: 'numeric' })}`,
    intro: `${mallArea(m)}.${m.gla ? ` ${thousands(m.gla)} m² of shops` : ''}${formatNames.length ? `${m.gla ? ', with' : ' With'} ${listOf(formatNames)} screens.` : m.gla ? '.' : ''}`,
    eyebrow: `In-mall media · ${m.province}`,
    stats,
    source: [p ? `Shoppers: ${profileSource(m)}.` : 'Shopper profile on request.', m.media ? 'Recall: TGISA, April 2022.' : ''].filter(Boolean).join(' '),
    chart,
    audience,
    media: shown.map((f) => ({
      count: f.count,
      title: `${f.format} ${f.count === 1 ? 'screen' : 'screens'}`,
      where: spotsLine({ places: f.places.slice(0, 3), stores: f.stores }, 3) || 'Positions confirmed on booking',
    })),
    moreMedia: byFormat.length - shown.length,
    why: why(m, all, byFormat),
    promises: PROMISES,
    footnote: `${visits ? 'Visits: landlord’s entrance counts. ' : ''}Subject to availability; sites may change and units are confirmed on booking.`,
    photo: isCleared(photo) ? photo.src : null,
    photoPending: Boolean(photo && !isCleared(photo)),
  };
}
