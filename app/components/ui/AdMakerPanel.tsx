'use client';

import { useState } from 'react';
import { api, ApiError } from '@/lib/api';
import type { AiAd } from '@/lib/api';
import { composeAd } from '@/lib/adMaker';
import type { AdWords } from '@/lib/adMaker';

/*
 * "Create an ad with AI", in the mock-up studio: brand, what it's for and a
 * style; the AI writes the words, picks the colours and makes the picture;
 * the words are set over it here, at the screen's exact size, and stay
 * editable. The last ad is kept for the visit, so it can be refitted to
 * another screen's shape without asking the AI again.
 */

export interface MadeAd {
  readonly image: HTMLImageElement;
  readonly blob: Blob;
  readonly name: string;
}

interface Kept {
  readonly picture: HTMLImageElement;
  readonly words: AdWords;
  readonly logo: HTMLImageElement | null;
  readonly form: { brand: string; offer: string; details: string; style: string };
}

/** The last AI ad, per mall: each mall's mock-ups use only what was made for it. */
const LAST = new Map<string, Kept>();

const STYLES = [
  ['bold', 'Bold'],
  ['premium', 'Premium'],
  ['fresh', 'Fresh'],
  ['playful', 'Playful'],
] as const;

async function pictureOf(ad: AiAd): Promise<HTMLImageElement> {
  const img = new Image();
  img.src = `data:image/jpeg;base64,${ad.image}`;
  await img.decode();
  return img;
}

async function readLogo(file: File): Promise<HTMLImageElement> {
  if (!file.type.startsWith('image/')) throw new Error('logo');
  const img = new Image();
  img.src = URL.createObjectURL(file);
  await img.decode();
  return img;
}

/** Refits the last AI ad to a screen of this size, without the AI. Null if there's none. */
export async function refitLastAd(mall: string, width: number, height: number): Promise<MadeAd | null> {
  const last = LAST.get(mall);
  if (!last) return null;
  const { image, blob } = await composeAd(last.picture, last.words, width, height, last.logo);
  return { image, blob, name: `${last.words.brand} – AI ad.jpg` };
}
export const hasLastAd = (mall: string) => LAST.has(mall);

export function AdMakerPanel({ mall, size, onMade, onClose }: { mall: string; size: { width: number; height: number }; onMade: (ad: MadeAd) => void; onClose: () => void }) {
  const last = LAST.get(mall);
  const [form, setForm] = useState(last?.form ?? { brand: '', offer: '', details: '', style: 'bold' });
  const [logo, setLogo] = useState<HTMLImageElement | null>(last?.logo ?? null);
  const [words, setWords] = useState<AdWords | null>(last?.words ?? null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const field = 'h-10 rounded-lg border border-border-strong bg-bg px-3 text-body-sm text-fg';
  const btn = 'inline-flex h-10 items-center justify-center rounded-full px-4 text-body-sm font-semibold disabled:opacity-50';

  const show = async (picture: HTMLImageElement, w: AdWords, l: HTMLImageElement | null) => {
    LAST.set(mall, { picture, words: w, logo: l, form });
    const { image, blob } = await composeAd(picture, w, size.width, size.height, l);
    onMade({ image, blob, name: `${w.brand} – AI ad.jpg` });
  };

  const create = async () => {
    if (!form.brand.trim() || !form.offer.trim()) {
      setError('Fill in the brand and what the ad is for.');
      return;
    }
    setError(null);
    setBusy('The AI is writing the ad and making the picture. About 20 seconds…');
    try {
      const ad = await api.aiMakeAd({ ...form, ratio: size.width / size.height });
      const w: AdWords = { brand: form.brand.trim(), headline: ad.headline, subline: ad.subline, cta: ad.cta, background: ad.background, text: ad.text, accent: ad.accent, side: ad.side };
      setWords(w);
      await show(await pictureOf(ad), w, logo);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'The ad couldn’t be made just now. Try again in a minute.');
    } finally {
      setBusy(null);
    }
  };

  /** New words or logo: set again over the same picture. */
  const redo = async (w: AdWords, l: HTMLImageElement | null) => {
    const kept = LAST.get(mall);
    if (!kept) return;
    setWords(w);
    await show(kept.picture, w, l);
  };

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-accent/40 bg-bg-subtle p-3">
      <div className="flex items-center justify-between">
        <span className="text-body-sm font-semibold text-fg">✦ Create an ad with AI</span>
        <button type="button" onClick={onClose} className="text-[12.5px] font-semibold text-fg-muted hover:text-fg">Close</button>
      </div>
      <label className="flex flex-col gap-1 text-[12.5px] text-fg-muted">
        Brand
        <input className={field} value={form.brand} maxLength={60} onChange={(e) => setForm({ ...form, brand: e.target.value })} placeholder="e.g. Sunlight" />
      </label>
      <label className="flex flex-col gap-1 text-[12.5px] text-fg-muted">
        What it’s for
        <input className={field} value={form.offer} maxLength={200} onChange={(e) => setForm({ ...form, offer: e.target.value })} placeholder="e.g. New lemon dishwashing liquid" />
      </label>
      <label className="flex flex-col gap-1 text-[12.5px] text-fg-muted">
        Anything else (optional)
        <input className={field} value={form.details} maxLength={400} onChange={(e) => setForm({ ...form, details: e.target.value })} placeholder="An offer, a date, where to buy it" />
      </label>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Style">
        {STYLES.map(([id, label]) => (
          <button key={id} type="button" aria-pressed={form.style === id} onClick={() => setForm({ ...form, style: id })} className={`h-8 rounded-full px-3 text-[12.5px] font-semibold ${form.style === id ? 'bg-accent text-fg-on-accent' : 'border border-border-strong text-fg'}`}>
            {label}
          </button>
        ))}
      </div>
      <label className="flex items-center gap-2 text-[12.5px] text-fg-muted">
        Logo (optional)
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp,image/svg+xml"
          className="min-w-0 text-[12px]"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            try {
              const l = await readLogo(f);
              setLogo(l);
              if (words) await redo(words, l);
            } catch {
              setError('That logo couldn’t be opened. Try a PNG with a clear background.');
            }
          }}
        />
      </label>
      <button type="button" onClick={() => void create()} disabled={Boolean(busy)} className={`${btn} bg-accent text-fg-on-accent hover:bg-accent-hover`}>
        {busy ? 'Creating…' : words ? 'Create another version' : 'Create the ad'}
      </button>
      {busy ? <p role="status" className="text-[12px] text-fg-muted">{busy}</p> : null}
      {error ? <p role="alert" className="text-[12.5px] text-danger-fg">{error}</p> : null}

      {words && !busy ? (
        <div className="flex flex-col gap-2 border-t border-border pt-3">
          <span className="text-[12.5px] font-semibold text-fg">Edit the words</span>
          {(['headline', 'subline', 'cta'] as const).map((k) => (
            <input
              key={k}
              className={field}
              value={words[k]}
              aria-label={k === 'cta' ? 'Call to action' : k === 'headline' ? 'Headline' : 'Subline'}
              onChange={(e) => setWords({ ...words, [k]: e.target.value })}
              onBlur={() => void redo(words, logo)}
              onKeyDown={(e) => e.key === 'Enter' && void redo(words, logo)}
            />
          ))}
          <p className="text-[12px] text-fg-subtle">AI-made, for showing the idea. Check brand guidelines before it runs; the final artwork comes from the client or their agency.</p>
        </div>
      ) : null}
    </div>
  );
}
