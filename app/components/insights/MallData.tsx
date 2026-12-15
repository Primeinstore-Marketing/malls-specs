'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { api } from '@/lib/api';
import { refreshLiveData } from '@/lib/liveData';
import { DECK_MALLS, mallName } from '@/lib/insights';
import { buildMallWorkbook, mallHealth, readMallWorkbook } from '@/lib/insights/mallWorkbook';
import type { WorkbookRead } from '@/lib/insights/mallWorkbook';
import { useAdminSession } from '@/components/auth/AdminSession';
import { Page, RequireSignIn } from '@/components/portal/ui';

/*
 * Mall data: where the insights team (and admins) keep each mall's figures
 * accurate. See what's missing or old, download every mall in one workbook,
 * correct it in Excel and upload it: every change is shown mall by mall,
 * with checks, and only the malls you tick are saved.
 */

const BTN = 'inline-flex h-11 items-center rounded-full px-5 text-body-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50';

function Health() {
  const [attention, setAttention] = useState(true);
  const rows = [...DECK_MALLS]
    .map((m) => ({ m, h: mallHealth(m) }))
    .sort((a, b) => b.h.missing - a.h.missing || Number(b.h.old) - Number(a.h.old) || mallName(a.m).localeCompare(mallName(b.m)));
  const shown = attention ? rows.filter((r) => r.h.missing || r.h.old) : rows;
  const labels = rows[0]?.h.checks.map((c) => c.label) ?? [];
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-display-sm text-fg">How complete each mall is</h2>
          <p className="text-body-sm text-fg-muted">
            {rows.filter((r) => !r.h.missing && !r.h.old).length} of {rows.length} malls are complete and up to date.
          </p>
        </div>
        <label className="flex items-center gap-2 text-body-sm text-fg">
          <input type="checkbox" checked={attention} onChange={(e) => setAttention(e.target.checked)} />
          Only malls needing attention
        </label>
      </div>
      <div className="overflow-x-auto rounded-2xl border border-border">
        <table className="w-full text-left text-body-sm">
          <thead className="bg-bg-subtle text-fg-muted">
            <tr>
              <th className="px-3 py-2 font-semibold">Mall</th>
              <th className="px-3 py-2 font-semibold">Figures as of</th>
              {labels.map((l) => <th key={l} className="px-3 py-2 text-center font-semibold">{l}</th>)}
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {shown.map(({ m, h }) => (
              <tr key={m.id} className="border-t border-border">
                <td className="px-3 py-2 font-semibold text-fg">{mallName(m)}</td>
                <td className={`px-3 py-2 ${h.old ? 'text-warning-fg' : 'text-fg-muted'}`}>{h.asOf ?? 'No date'}{h.old ? ' · old' : ''}</td>
                {h.checks.map((c) => (
                  <td key={c.label} className="px-3 py-2 text-center" title={c.ok ? `${c.label}: filled in` : `${c.label}: missing`}>
                    {c.ok ? <span className="text-success-fg">✓</span> : <span className="font-bold text-danger-fg">–</span>}
                  </td>
                ))}
                <td className="whitespace-nowrap px-3 py-2 text-right">
                  <Link href={`/insights/mall?id=${m.id}`} className="text-accent hover:underline">Insights</Link>
                  {' · '}
                  <Link href={`/insights/one-pager?id=${m.id}&from=data`} className="text-accent hover:underline">One-pager</Link>
                </td>
              </tr>
            ))}
            {!shown.length ? <tr><td colSpan={labels.length + 3} className="px-3 py-6 text-center text-fg-muted">Every mall is complete and up to date.</td></tr> : null}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Workbook() {
  const [busy, setBusy] = useState<string | null>(null);
  const [read, setRead] = useState<WorkbookRead | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const download = async () => {
    setBusy('Building the workbook…');
    setError(null);
    try {
      const { blob, fileName } = await buildMallWorkbook();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setError(`The workbook couldn’t be built: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  };

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setBusy('Reading the workbook…');
    setError(null);
    setSaved(null);
    try {
      const r = await readMallWorkbook(file);
      setRead(r);
      setPicked(new Set(r.updates.filter((u) => !u.errors.length && u.changes.length).map((u) => u.id)));
    } catch (e) {
      setError(`That file couldn’t be read as the mall data workbook: ${(e as Error).message}`);
    } finally {
      setBusy(null);
      if (input.current) input.current.value = '';
    }
  };

  const save = async () => {
    if (!read) return;
    const list = read.updates.filter((u) => picked.has(u.id));
    const done: string[] = [];
    try {
      for (const [i, u] of list.entries()) {
        setBusy(`Saving ${u.name} (${i + 1} of ${list.length})…`);
        await api.putContent(`mall:${u.id}`, u.next);
        done.push(u.name);
      }
      await refreshLiveData();
      setSaved(`Saved ${done.length} mall${done.length === 1 ? '' : 's'}. One-pagers, insights and proposals use the new figures now.`);
      setRead(null);
    } catch (e) {
      setError(`Saved ${done.length} of ${list.length}, then: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="flex flex-col gap-2 rounded-2xl border border-border bg-bg p-5">
          <span className="text-label-md font-semibold uppercase text-accent">Step 1</span>
          <h2 className="text-body-lg font-semibold text-fg">Download every mall</h2>
          <p className="text-body-sm text-fg-muted">One Excel workbook with what the site has now: footfall, the shopper profile, recall and where the screens stand. Correct it; a blank cell keeps what’s there.</p>
          <button type="button" disabled={Boolean(busy)} onClick={() => void download()} className={`${BTN} self-start bg-accent text-fg-on-accent hover:bg-accent-hover`}>Download workbook</button>
        </div>
        <div
          className="flex flex-col gap-2 rounded-2xl border border-dashed border-border-strong bg-bg-subtle p-5"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            void upload(e.dataTransfer.files[0]);
          }}
        >
          <span className="text-label-md font-semibold uppercase text-accent">Step 2</span>
          <h2 className="text-body-lg font-semibold text-fg">Upload it back</h2>
          <p className="text-body-sm text-fg-muted">Drop the workbook here. You’ll see every change, mall by mall, before anything is saved.</p>
          <input ref={input} type="file" accept=".xlsx" className="hidden" onChange={(e) => void upload(e.target.files?.[0])} />
          <button type="button" disabled={Boolean(busy)} onClick={() => input.current?.click()} className={`${BTN} self-start border border-border-strong bg-bg text-fg hover:bg-bg-subtle`}>Choose file</button>
        </div>
      </div>

      {busy ? <p className="text-body-sm text-fg-muted" role="status">{busy}</p> : null}
      {error ? <p className="rounded-xl bg-danger-bg p-4 text-body-sm text-danger-fg" role="alert">{error}</p> : null}
      {saved ? <p className="rounded-xl bg-success-bg p-4 text-body-sm text-success-fg" role="status">{saved}</p> : null}

      {read ? (
        <div className="flex flex-col gap-3">
          <h2 className="text-display-sm text-fg">Review the changes</h2>
          <p className="text-body-sm text-fg-muted">
            {read.updates.filter((u) => u.changes.length).length} mall{read.updates.filter((u) => u.changes.length).length === 1 ? '' : 's'} changed, {read.unchanged} unchanged
            {read.updates.some((u) => u.errors.length) ? `, ${read.updates.filter((u) => u.errors.length).length} can’t be saved until the workbook is fixed` : ''}.
          </p>
          {read.problems.map((p) => <p key={p} className="rounded-xl bg-warning-bg p-3 text-body-sm text-warning-fg">{p}</p>)}
          {read.updates.map((u) => {
            const blocked = u.errors.length > 0;
            return (
              <div key={u.id} className={`flex flex-col gap-2 rounded-2xl border p-4 ${blocked ? 'border-danger-fg/40' : 'border-border'}`}>
                <label className="flex items-center gap-2 text-body-lg font-semibold text-fg">
                  <input
                    type="checkbox"
                    disabled={blocked || !u.changes.length}
                    checked={picked.has(u.id)}
                    onChange={(e) => setPicked((s) => { const n = new Set(s); if (e.target.checked) n.add(u.id); else n.delete(u.id); return n; })}
                  />
                  {u.name}
                </label>
                {u.errors.map((x) => <p key={x} className="text-body-sm font-semibold text-danger-fg">✕ {x}</p>)}
                {u.warnings.map((x) => <p key={x} className="text-body-sm text-warning-fg">! {x}</p>)}
                {u.changes.length ? (
                  <ul className="flex flex-col gap-1 text-body-sm text-fg">
                    {u.changes.map((c, i) => (
                      <li key={i}>
                        <span className="font-semibold">{c.what}:</span> {c.from ? <><span className="text-fg-muted line-through">{c.from}</span> → </> : null}{c.to}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            );
          })}
          <div className="flex flex-wrap gap-3">
            <button type="button" disabled={Boolean(busy) || !picked.size} onClick={() => void save()} className={`${BTN} bg-accent text-fg-on-accent hover:bg-accent-hover`}>
              Save {picked.size} mall{picked.size === 1 ? '' : 's'}
            </button>
            <button type="button" disabled={Boolean(busy)} onClick={() => setRead(null)} className={`${BTN} border border-border-strong bg-bg text-fg hover:bg-bg-subtle`}>Cancel</button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function MallDataPage() {
  const { canEditMallData } = useAdminSession();
  if (!canEditMallData) {
    return (
      <Page>
        <h1 className="text-display-xl text-fg">Mall data</h1>
        <p className="max-w-prose text-body-lg text-fg-muted">Mall data is for the insights team and admins. Ask an admin to give your account the Insights role.</p>
      </Page>
    );
  }
  return (
    <Page>
      <div className="flex flex-col gap-2">
        <span className="text-label-md font-semibold uppercase text-accent">Insights</span>
        <h1 className="text-display-xl text-fg">Mall data</h1>
        <p className="max-w-prose text-body-lg text-fg-muted">Keep every mall’s figures accurate. They feed the one-pagers, the insights pages and proposals.</p>
      </div>
      <Workbook />
      <Health />
    </Page>
  );
}

export function MallData() {
  return <RequireSignIn what="mall data">{() => <MallDataPage />}</RequireSignIn>;
}
