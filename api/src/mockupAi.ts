/**
 * AI for the mock-up studio (Workers AI, no keys to keep):
 *   - findScreen: where the advertising screen is in a photo, as a rough box.
 *     The browser then finds the exact corners from the photo's edges
 *     (app/lib/screenDetect.ts); vision models place boxes well but corners loosely.
 *   - makeAd: an ad for a brand, made for the screen's shape: the words and
 *     colours from a language model, the picture from an image model. The
 *     browser sets the words over the picture, so the text is always spelt right.
 */

const VISION = '@cf/mistralai/mistral-small-3.1-24b-instruct';
const WRITER = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
const PAINTER = '@cf/leonardo/lucid-origin';

const SCREEN_PROMPT = `This photo was taken inside a shopping mall. Find the largest digital advertising screen in it (an LED video wall or a large LCD display showing an ad; not a shop sign, a printed poster or a direction sign). Give its bounding box as percentages of the photo's width and height: left, top, right, bottom (0 is the left or top edge, 100 the right or bottom edge). Answer with JSON only: {"found":true,"box":[left,top,right,bottom]} or {"found":false}.`;

export type Box = [number, number, number, number];

/** The screen's box in percent of the photo (left, top, right, bottom), or null. */
export async function findScreen(ai: Ai, image: string): Promise<Box | null> {
  const out = (await ai.run(VISION as never, {
    messages: [{ role: 'user', content: [{ type: 'text', text: SCREEN_PROMPT }, { type: 'image_url', image_url: { url: image } }] }],
    max_tokens: 120,
    temperature: 0,
  } as never)) as { response?: unknown; choices?: { message?: { content?: unknown } }[] };
  const text = String(out.choices?.[0]?.message?.content ?? out.response ?? '');
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const j = JSON.parse(m[0]) as { found?: boolean; box?: unknown };
    if (!j.found || !Array.isArray(j.box) || j.box.length !== 4) return null;
    let b = j.box.map(Number) as Box;
    if (b.some((n) => !Number.isFinite(n))) return null;
    // Some answers come as 0–1 fractions.
    if (b.every((n) => n <= 1)) b = b.map((n) => n * 100) as Box;
    b = b.map((n) => Math.max(0, Math.min(100, n))) as Box;
    if (b[2] - b[0] < 1 || b[3] - b[1] < 1) return null;
    return b;
  } catch {
    return null;
  }
}

export interface AdBrief {
  readonly brand: string;
  readonly offer: string;
  readonly details: string;
  readonly style: string;
  /** Width ÷ height of the screen. */
  readonly ratio: number;
}

export interface AdCopy {
  readonly headline: string;
  readonly subline: string;
  readonly cta: string;
  /** Hex colours. */
  readonly background: string;
  readonly text: string;
  readonly accent: string;
  /** Where the words go: the picture leaves that side clear. */
  readonly side: 'left' | 'right' | 'top' | 'bottom';
  readonly picture: string;
}

const STYLES: Record<string, string> = {
  bold: 'bold, punchy retail advertising with strong colour',
  premium: 'premium, minimal, elegant luxury advertising',
  fresh: 'fresh, bright, natural and friendly',
  playful: 'playful, fun and energetic',
};

const COPY_SCHEMA = {
  type: 'object',
  properties: {
    headline: { type: 'string' },
    subline: { type: 'string' },
    cta: { type: 'string' },
    background: { type: 'string' },
    text: { type: 'string' },
    accent: { type: 'string' },
    picture: { type: 'string' },
  },
  required: ['headline', 'subline', 'cta', 'background', 'text', 'accent', 'picture'],
};

const hex = (v: unknown, fallback: string) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v.trim()) ? v.trim() : fallback);
const clip = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

export async function writeAd(ai: Ai, brief: AdBrief): Promise<AdCopy> {
  // Wide screens put the words beside the picture; tall ones above or below it.
  const side = (brief.ratio >= 1.2 ? 'left' : 'bottom') as AdCopy['side'];
  const style = STYLES[brief.style] ?? STYLES.bold;
  const system = `You write digital-screen ads for shopping malls in South Africa. Shoppers walk past and glance for two seconds, so: a headline of at most 6 words, a subline of at most 10 words, and a call to action of at most 4 words (like "Shop now in store" or "Find us on level 1"). Use South African English. Never invent prices, discounts, dates or claims that aren't in the brief; if the brief has none, sell the feeling. Pick three hex colours that suit the brand: background, text (readable on the background) and accent. Describe the picture for an image generator in one sentence: the product or the mood, photographic, with nothing written in it, and with the ${side} ${side === 'left' || side === 'right' ? 'two-fifths' : 'third'} of the frame left empty and calm for the words. Answer in JSON.`;
  const user = `Brand: ${brief.brand}\nWhat to advertise: ${brief.offer}\n${brief.details ? `More: ${brief.details}\n` : ''}Style: ${style}`;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const out = (await ai.run(WRITER as never, {
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        response_format: { type: 'json_schema', json_schema: COPY_SCHEMA },
        max_tokens: 600,
        temperature: 0.8,
      } as never)) as { response?: unknown };
      const raw = (typeof out.response === 'string' ? JSON.parse(out.response) : out.response) as Record<string, unknown>;
      const headline = clip(raw.headline, 60);
      const picture = clip(raw.picture, 600);
      if (!headline || !picture) continue;
      return {
        headline,
        subline: clip(raw.subline, 90),
        cta: clip(raw.cta, 30),
        background: hex(raw.background, '#0d1e3f'),
        text: hex(raw.text, '#ffffff'),
        accent: hex(raw.accent, '#2861fd'),
        side,
        picture,
      };
    } catch (error) {
      if (attempt === 1) throw error;
    }
  }
  throw new Error('The AI’s answer didn’t come out right. Try again.');
}

/** The picture, base64 JPEG, about the screen's shape (the browser crops it exactly). */
export async function paintAd(ai: Ai, copy: AdCopy, ratio: number): Promise<string> {
  const long = 1344;
  const r = Math.max(0.33, Math.min(3, ratio));
  const round = (n: number) => Math.max(512, Math.round(n / 64) * 64);
  const width = r >= 1 ? long : round(long * r);
  const height = r >= 1 ? round(long / r) : long;
  const clear = copy.side === 'left' || copy.side === 'right' ? `the ${copy.side} 40% of the image is empty, calm background` : `the ${copy.side} third of the image is empty, calm background`;
  const prompt = `${copy.picture} Advertising key visual, high-end commercial photography, ${clear}, no text, no letters, no words, no logos, no watermark.`;
  const out = (await ai.run(PAINTER as never, { prompt, width, height, steps: 25 } as never)) as { image?: string };
  if (!out.image) throw new Error('The AI didn’t make a picture. Try again.');
  return out.image;
}
