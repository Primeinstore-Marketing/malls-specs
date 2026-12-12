/**
 * Where a package's screens stand, read from the deck's site text, e.g.
 * "Cresta, UL Hush Puppies,Jet,Lovisa,Cross Trainer, Cresta Mall, Randburg"
 * → places [] and stores ["Hush Puppies", "Jet", "Lovisa", "Cross Trainer"];
 * "Menlyn Park Video Walls, Cavendish Court, Menlyn Park Mall, Pretoria"
 * → places ["Cavendish Court"].
 *
 * The text is as typed on the slides (level codes, the mall and town
 * repeated, stray punctuation), so this keeps what reads as a court,
 * entrance or store and drops the rest. Pure: no imports, easy to test.
 */

export interface Spots {
  /** Courts, entrances and other parts of the mall. */
  readonly places: string[];
  /** Stores and restaurants the screens stand near. */
  readonly stores: string[];
}

const TOWNS = /^(pretoria|randburg|sandton|durban|cape town|johannesburg|roodepoort|kuilsriver|benoni|bloemfontein|rustenburg|port elizabeth|gqeberha|durbanville|somerset west|la lucia|ballito|alberton|krugersdorp|mondeor|umhlanga|centurion|adderley street|malls?|shopping cent(re|er))$/i;
const PLACE = /\b(court|entrance|avenue|foodcourt|food court|walkway|piazza|square|level)\b/i;

/** Tidy one piece: level codes off the front, "Foodcourt" spelled out, words like "Facing" and "Near" dropped. */
function tidy(s: string): string {
  return s
    .replace(/[()]/g, ' ')
    .replace(/^\s*(?:UL|LL|BL|LG|UG|GL)(?:[\s-]+|$)/i, '')
    .replace(/^\s*(?:Level|Upper)\s*\d+\s*/i, '')
    .replace(/^\s*[A-Z]\d+\s+/, '')
    .replace(/\s+Malls?$/i, '')
    .replace(/^\s*(?:facing|near|opposite|next to|at)\s+/i, '')
    .replace(/\bfoodcourt\b/i, 'Food Court')
    .replace(/\bEntr?\b\.?\s*(\d)/i, 'Entrance $1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** "LL Entrance 1 Post Office" → ["Entrance 1", "Post Office"]; "Fashion Court Diesel" → ["Fashion Court", "Diesel"]. */
function splitPlace(s: string): string[] {
  if (/^Entrance\s*\d+(?:\s*&\s*\d+)?$/i.test(s)) return [s];
  const entrance = s.match(/^(Entrance\s*\d+(?:\s*&\s*\d+)?)\s+(.+)$/i);
  if (entrance) return [entrance[1], entrance[2]];
  const court = s.match(/^(.+?\bCourt)\s+(?!known)(.+)$/i);
  if (court) return [court[1], court[2]];
  const known = s.match(/\bknown as\s+(.+)$/i);
  if (known) return [known[1]];
  return [s];
}

/**
 * @param text The package's site text.
 * @param mallWords Words that name the mall ("Cresta", "Menlyn Park"): pieces containing them are the mall, not a spot.
 */
export function siteSpots(text: string, mallWords: readonly string[]): Spots {
  // "Tyger Valley" is also typed "Tygervalley".
  const mall = [...new Set(mallWords.flatMap((w) => [w.toLowerCase(), w.toLowerCase().replace(/\s+/g, '')]))].filter((w) => w.length > 2);
  const places: string[] = [];
  const stores: string[] = [];
  const seen = new Set<string>();
  const pieces = text
    .split(/,|;|\s-\s|\s\.|:|\band\b(?= [A-Z])/)
    .map(tidy)
    .flatMap((p) => {
      // A store name typed straight onto the mall's name: "Sausage Salon Greenstone Mall".
      for (const w of mall) {
        const low = p.toLowerCase();
        const i = low.endsWith(` ${w}`) ? low.length - w.length : low.indexOf(` ${w} mall`) + 1;
        if (i > 0) return [p.slice(0, i).trim()];
      }
      return [p];
    })
    .flatMap(splitPlace)
    .map(tidy);
  for (const p of pieces) {
    const low = p.toLowerCase();
    if (p.length < 3 || /^(the|and|de)$/i.test(p) || /\d{2,}|\bcnr\b|\bstreet\b|\bdrive\b|\brd\b|video walls?|\bsky\b/i.test(p)) continue;
    if (TOWNS.test(p) || mall.some((w) => low.includes(w)) || /\bmall\b/i.test(p)) continue;
    if (seen.has(low)) continue;
    seen.add(low);
    (PLACE.test(p) ? places : stores).push(p);
  }
  return { places, stores };
}

/** "a, b and c". */
export function listOf(xs: readonly string[]): string {
  if (xs.length <= 1) return xs.join('');
  return `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;
}

/** One line for a package: "Food Court · near Jet, Lovisa and Hush Puppies". Empty when nothing could be read. */
export function spotsLine(s: Spots, maxStores = 4): string {
  const near = s.stores.slice(0, maxStores);
  return [s.places.slice(0, 3).join(', '), near.length ? `near ${listOf(near)}` : ''].filter(Boolean).join(' · ').replace(/^near/, 'Near');
}
