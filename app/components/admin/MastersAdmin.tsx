'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { getAssets } from '@/lib/catalogue';
import { screenPhotos } from '@/lib/insights';
import { specHref, useLiveData } from '@/lib/liveData';
import { getMalls, getScreenSize } from '@/lib/malls';
import { masterFor, removeMasterFor, saveMasterFromPsd, subscribeMasters } from '@/lib/mockupMaster';
import { AdminGate, primaryBtn, quietBtn } from './AdminGate';

/**
 * PSD masters for many screens at once. Drop the files in; each is matched to
 * its screen by its file name ("Mall – Screen.psd", as the masters were made),
 * checked by the admin, then uploaded one after another.
 */

interface Screen {
  readonly id: string;
  readonly mall: string;
  readonly title: string;
  readonly panels: number;
  /** Has a photo to make a master from. */
  readonly photo: boolean;
  readonly size: { width: number; height: number } | null;
}

type Status =
  | { kind: 'waiting' }
  | { kind: 'reading' | 'saving' }
  | { kind: 'done'; text: string }
  | { kind: 'failed'; text: string };

interface Row {
  readonly key: string;
  readonly file: File;
  specId: string;
  /** How the screen was picked: by its name, a best guess, or by the admin. */
  how: 'name' | 'guess' | 'picked' | 'none';
  status: Status;
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const OTHER = 'Other screens';

const fullName = (s: Screen) => (!s.mall || s.title.toLowerCase().includes(s.mall.toLowerCase()) ? s.title : `${s.mall} – ${s.title}`);

/** The screen a file is for, from its name. */
function match(fileName: string, screens: readonly Screen[]): { specId: string; how: Row['how'] } {
  const base = fileName.replace(/\.psd$/i, '').replace(/\s*(\(\d+\)|copy( \d+)?)$/i, '');
  const byId = base.match(/spec-[a-z0-9-]+/)?.[0];
  if (byId && screens.some((s) => s.id === byId)) return { specId: byId, how: 'name' };
  const n = norm(base);
  const exact = screens.find((s) => norm(fullName(s)) === n);
  if (exact) return { specId: exact.id, how: 'name' };
  const byTitle = screens.filter((s) => norm(s.title) === n);
  if (byTitle.length === 1) return { specId: byTitle[0].id, how: 'name' };
  // Best guess: the most words in common.
  const words = new Set(n.split(' '));
  const scored = screens
    .map((s) => {
      const w = new Set(norm(fullName(s)).split(' '));
      const common = [...words].filter((x) => w.has(x)).length;
      return { s, score: common / new Set([...words, ...w]).size };
    })
    .sort((a, b) => b.score - a.score);
  if (scored[0] && scored[0].score >= 0.5 && (!scored[1] || scored[0].score > scored[1].score)) return { specId: scored[0].s.id, how: 'guess' };
  return { specId: '', how: 'none' };
}

function Masters() {
  const { catalogue } = useLiveData();
  // Re-render when a master is saved or removed.
  const [, bump] = useState(0);
  useEffect(() => subscribeMasters(() => bump((n) => n + 1)), []);

  // Every screen, by mall; screens of no listed mall go under "Other screens".
  const malls = useMemo(() => {
    const mallOf = new Map<string, string>();
    for (const m of getMalls(catalogue)) for (const id of m.specIds) mallOf.set(id, m.name);
    const groups = new Map<string, Screen[]>();
    for (const s of Object.values(catalogue.specifications)) {
      if (!s || s.archivedAt) continue;
      const mall = mallOf.get(s.id) ?? OTHER;
      const list = groups.get(mall) ?? [];
      const photo = getAssets(s.mediaIds, catalogue).some((a) => a.kind === 'image') || screenPhotos(s.id).length > 0;
      list.push({ id: s.id, mall: mall === OTHER ? '' : mall, title: s.title, panels: s.screenLayout?.panels?.length ?? 0, photo, size: getScreenSize(s) });
      groups.set(mall, list);
    }
    return [...groups]
      .map(([name, screens]) => ({ name, screens: screens.sort((a, b) => a.title.localeCompare(b.title)) }))
      .sort((a, b) => (a.name === OTHER ? 1 : b.name === OTHER ? -1 : a.name.localeCompare(b.name)));
  }, [catalogue]);
  const screens = useMemo(() => malls.flatMap((m) => m.screens), [malls]);
  const byId = useMemo(() => new Map(screens.map((s) => [s.id, s])), [screens]);
  const withMaster = screens.filter((s) => masterFor(s.id));
  const missing = malls.map((m) => ({ name: m.name, screens: m.screens.filter((s) => !masterFor(s.id)) })).filter((m) => m.screens.length);
  const missingCount = screens.length - withMaster.length;
  const noPhoto = screens.filter((s) => !masterFor(s.id) && !s.photo).length;

  const [rows, setRows] = useState<Row[]>([]);
  const [running, setRunning] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [removeNote, setRemoveNote] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!running) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [running]);

  const add = (files: FileList | File[] | null) => {
    if (!files) return;
    // Copied now: the input's list empties when it's cleared below.
    const psds = [...files]
      .filter((f) => /\.psd$/i.test(f.name))
      .map((f): Row => ({ key: `${f.name}|${f.size}|${f.lastModified}`, file: f, ...match(f.name, screens), status: { kind: 'waiting' } }));
    setRows((old) => {
      const have = new Set(old.map((r) => r.key));
      return [...old, ...psds.filter((r) => !have.has(r.key))];
    });
    if (input.current) input.current.value = '';
  };

  const update = (key: string, change: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...change } : r)));

  // Two files for one screen: only the first is uploaded.
  const firstFor = new Map<string, string>();
  for (const r of rows) if (r.specId && r.status.kind !== 'done' && !firstFor.has(r.specId)) firstFor.set(r.specId, r.key);
  const isDuplicate = (r: Row) => Boolean(r.specId) && r.status.kind !== 'done' && firstFor.get(r.specId) !== r.key;
  const ready = rows.filter((r) => r.specId && !isDuplicate(r) && (r.status.kind === 'waiting' || r.status.kind === 'failed'));
  const unmatched = rows.filter((r) => !r.specId && r.status.kind !== 'done').length;
  const done = rows.filter((r) => r.status.kind === 'done').length;
  const failed = rows.filter((r) => r.status.kind === 'failed').length;

  async function uploadAll() {
    setRunning(true);
    for (const r of ready) {
      const s = byId.get(r.specId);
      if (!s) continue;
      try {
        const { summary } = await saveMasterFromPsd(s.id, r.file, s.panels, (step) => update(r.key, { status: { kind: step } }), s.size);
        update(r.key, { status: { kind: 'done', text: `Saved: ${summary}` } });
      } catch (err) {
        update(r.key, { status: { kind: 'failed', text: err instanceof Error ? err.message : 'It couldn’t be saved.' } });
      }
    }
    setRunning(false);
  }

  async function remove(specId: string) {
    setRemoveNote(null);
    try {
      await removeMasterFor(specId);
    } catch (err) {
      setRemoveNote(err instanceof Error ? err.message : 'It couldn’t be removed.');
    } finally {
      setConfirm(null);
    }
  }

  return (
    <div className="flex flex-col gap-6 pb-24">
      <div className="flex max-w-prose flex-col gap-2">
        <p className="text-body-md text-fg-muted">
          A screen’s Photoshop master makes every mock-up of it an exact fit: the ad goes onto the screen (or each panel) exactly, with anything in front of it kept in front. {withMaster.length} of {screens.length} screens have one; {missingCount} don’t (listed below).
        </p>
        <p className="text-body-sm text-fg-muted">
          Drop all the PSDs in at once. Each is matched to its screen by its file name; check the matches, then upload them all. A screen that already has a master gets the new one.
        </p>
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          add(e.dataTransfer.files);
        }}
        className={`flex flex-col items-center gap-3 rounded-3xl border-2 border-dashed px-6 py-10 text-center transition-colors duration-fast ${dragOver ? 'border-accent bg-accent-subtle' : 'border-border-strong bg-bg-subtle'}`}
      >
        <p className="text-body-lg font-semibold text-fg">Drop PSD masters here</p>
        <p className="text-body-sm text-fg-muted">Or choose them: open the masters folder and select all (⌘A).</p>
        <input ref={input} type="file" accept=".psd,image/vnd.adobe.photoshop" multiple className="hidden" onChange={(e) => add(e.target.files)} />
        <button type="button" className={primaryBtn} disabled={running} onClick={() => input.current?.click()}>
          Choose PSD files
        </button>
      </div>

      {rows.length ? (
        <section className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-body-sm text-fg-muted" aria-live="polite">
              {rows.length} files{done ? ` · ${done} saved` : ''}
              {failed ? ` · ${failed} failed` : ''}
              {unmatched ? ` · ${unmatched} need a screen picked` : ''}
            </p>
            <div className="flex gap-2">
              <button type="button" className={quietBtn} disabled={running} onClick={() => setRows([])}>
                Clear the list
              </button>
              <button type="button" className={primaryBtn} disabled={running || !ready.length} onClick={uploadAll}>
                {running ? 'Uploading…' : failed && ready.length === failed ? `Try the ${failed} again` : `Upload ${ready.length || ''} ${ready.length === 1 ? 'master' : 'masters'}`}
              </button>
            </div>
          </div>
          <ul className="flex flex-col divide-y divide-border overflow-hidden rounded-2xl border border-border bg-bg">
            {rows.map((r) => {
              const s = byId.get(r.specId);
              const dup = isDuplicate(r);
              const st = r.status;
              const busy = st.kind === 'reading' || st.kind === 'saving';
              return (
                <li key={r.key} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-body-sm font-semibold text-fg" title={r.file.name}>
                      {r.file.name}
                    </div>
                    <div className="text-[12.5px] text-fg-muted">
                      {(r.file.size / 1e6).toFixed(1)} MB
                      {s && masterFor(s.id) && st.kind !== 'done' ? ' · replaces this screen’s master' : ''}
                    </div>
                  </div>
                  <select
                    aria-label={`Screen for ${r.file.name}`}
                    value={r.specId}
                    disabled={running || st.kind === 'done'}
                    onChange={(e) => update(r.key, { specId: e.target.value, how: e.target.value ? 'picked' : 'none', status: { kind: 'waiting' } })}
                    className={`h-10 w-full rounded-lg border bg-bg px-3 text-body-sm text-fg sm:w-80 ${r.how === 'none' || dup ? 'border-danger-fg' : r.how === 'guess' ? 'border-accent' : 'border-border-strong'}`}
                  >
                    <option value="">Pick the screen…</option>
                    {malls.map((m) => (
                      <optgroup key={m.name} label={m.name}>
                        {m.screens.map((x) => (
                          <option key={x.id} value={x.id}>
                            {x.title}
                            {x.panels > 1 ? ` (${x.panels} panels)` : ''}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                  <div className="flex items-center gap-2 sm:w-72">
                    <span
                      role={st.kind === 'failed' ? 'alert' : undefined}
                      className={`min-w-0 flex-1 text-[12.5px] ${st.kind === 'failed' || dup || r.how === 'none' ? 'text-danger-fg' : st.kind === 'done' ? 'text-success-fg' : 'text-fg-muted'}`}
                    >
                      {st.kind === 'reading'
                        ? 'Reading…'
                        : st.kind === 'saving'
                          ? 'Saving…'
                          : st.kind === 'done' || st.kind === 'failed'
                            ? st.text
                            : dup
                              ? 'Another file is for this screen. Pick a different one or remove this file.'
                              : r.how === 'none'
                                ? 'No screen matched its name. Pick it.'
                                : r.how === 'guess'
                                  ? 'Best guess from its name. Check it.'
                                  : r.how === 'picked'
                                    ? 'Ready.'
                                    : 'Matched by its name.'}
                    </span>
                    {!busy && st.kind !== 'done' && !running ? (
                      <button type="button" aria-label={`Remove ${r.file.name} from the list`} onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} className="h-8 w-8 shrink-0 rounded-full text-fg-muted hover:bg-bg-subtle hover:text-fg">
                        ×
                      </button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <section className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="text-body-lg font-semibold text-fg">Screens without a master ({missingCount})</h2>
          {missingCount ? (
            <p className="max-w-prose text-body-sm text-fg-muted">
              Mock-ups of these are placed by hand.
              {noPhoto ? ` ${noPhoto} have no photo yet: add one to the screen first, then make its master in Photoshop from the template.` : ''}
            </p>
          ) : null}
        </div>
        {missingCount ? (
          <div className="flex flex-col gap-4">
            {missing.map((m) => (
              <div key={m.name} className="flex flex-col gap-1.5">
                <h3 className="text-label-md font-semibold uppercase text-fg-muted">{m.name}</h3>
                <ul className="flex flex-col divide-y divide-border overflow-hidden rounded-2xl border border-border bg-bg">
                  {m.screens.map((s) => (
                    <li key={s.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                      <span className="min-w-0 flex-1 text-body-sm font-semibold text-fg">
                        {s.title}
                        {s.panels > 1 ? <span className="font-normal text-fg-muted"> · {s.panels} panels</span> : null}
                      </span>
                      {s.photo ? null : (
                        <span className="inline-flex h-6 items-center rounded-full bg-bg-subtle px-2.5 text-[12px] font-semibold text-fg-muted">No photo yet</span>
                      )}
                      <Link href={specHref(s.id)} className="text-body-sm font-semibold text-accent hover:underline">
                        Open screen
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-body-sm text-success-fg">Every screen has a master.</p>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-body-lg font-semibold text-fg">Screens with a master ({withMaster.length})</h2>
        {removeNote ? <p role="alert" className="text-body-sm text-danger-fg">{removeNote}</p> : null}
        {withMaster.length ? (
          <ul className="flex flex-col divide-y divide-border overflow-hidden rounded-2xl border border-border bg-bg">
            {withMaster.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-3 p-3">
                <div className="min-w-0 flex-1">
                  <div className="text-body-sm font-semibold text-fg">{fullName(s)}</div>
                  <div className="truncate text-[12.5px] text-fg-muted">From {masterFor(s.id)?.file}</div>
                </div>
                {confirm === s.id ? (
                  <div className="flex gap-2">
                    <button type="button" onClick={() => remove(s.id)} className="inline-flex h-9 items-center rounded-full bg-danger-fg px-4 text-body-sm font-semibold text-bg">
                      Remove it for everyone
                    </button>
                    <button type="button" onClick={() => setConfirm(null)} className={quietBtn.replace('h-11', 'h-9')}>
                      Keep it
                    </button>
                  </div>
                ) : (
                  <button type="button" disabled={running} onClick={() => setConfirm(s.id)} className="text-body-sm font-semibold text-danger-fg hover:underline disabled:opacity-50">
                    Remove
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-body-sm text-fg-muted">None yet.</p>
        )}
      </section>
    </div>
  );
}

export function MastersAdmin() {
  return (
    <AdminGate>
      <Masters />
    </AdminGate>
  );
}
