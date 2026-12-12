'use client';

import Link from 'next/link';
import { useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { USERS } from '@/lib/portal/seed';
import { canEdit, docKind } from '@/lib/portal/logic';
import { portal, usePortalState } from '@/lib/portal/store';

/*
 * "Add to proposal", in the mock-up studio: the finished mock-up goes on one
 * of your proposals (the one you're working on, unless you pick another).
 * It shows on the proposal page, the client's link and the PowerPoint, and
 * can be taken off again here or on the proposal.
 */

export function MockupToProposal({ render, title, specId, disabled }: { render: () => Promise<{ blob: Blob; width: number; height: number }>; title: string; specId: string | null; disabled: boolean }) {
  const { campaigns, active, userId } = usePortalState();
  const user = USERS.find((u) => u.id === userId);
  const mine = user ? campaigns.filter((c) => user.role === 'sales' && canEdit(c, user) && docKind(c) !== 'sitelist') : [];
  const [pick, setPick] = useState<string>(() => (userId && mine.some((c) => c.id === active[userId]) ? active[userId] : mine[0]?.id ?? ''));
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ campaignId: string; mockupId: string; key: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!user || user.role !== 'sales') return null;

  const target = mine.find((c) => c.id === pick) ?? null;
  const btn = 'inline-flex h-11 items-center justify-center rounded-full px-4 text-body-sm font-semibold disabled:opacity-50';

  if (!mine.length) {
    return <p className="text-[12.5px] text-fg-muted">To add mock-ups to a proposal, <Link href="/portal/new?kind=proposal" className="font-semibold text-accent hover:underline">start a proposal</Link> first.</p>;
  }

  const add = async () => {
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      const { blob, width, height } = await render();
      const { key } = await api.uploadMockup(target.id, blob);
      const mockupId = portal.addMockup(target.id, { specId, title, key, width, height });
      setDone({ campaignId: target.id, mockupId, key });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'The mock-up couldn’t be added. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  const undo = () => {
    if (!done) return;
    portal.removeMockup(done.campaignId, done.mockupId);
    void api.deleteMockup(done.key).catch(() => {});
    setDone(null);
  };

  if (done) {
    const c = campaigns.find((x) => x.id === done.campaignId);
    return (
      <div className="flex flex-col gap-1 rounded-xl bg-success-bg px-3 py-2.5 text-body-sm text-success-fg" role="status">
        <span className="font-semibold">✓ On {c?.name ?? 'the proposal'}</span>
        <span className="flex gap-3">
          <Link href={`/portal/campaign?id=${done.campaignId}#mockups`} className="font-semibold underline">View the proposal</Link>
          <button type="button" onClick={undo} className="font-semibold underline">Remove</button>
          <button type="button" onClick={() => setDone(null)} className="font-semibold underline">Add another</button>
        </span>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {mine.length > 1 ? (
        <label className="flex flex-col gap-1 text-[12.5px] text-fg-muted">
          Proposal
          <select value={pick} onChange={(e) => setPick(e.target.value)} className="h-10 rounded-lg border border-border-strong bg-bg px-2 text-body-sm text-fg">
            {mine.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
      ) : null}
      <button type="button" onClick={() => void add()} disabled={disabled || busy || !target} className={`${btn} bg-accent text-fg-on-accent hover:bg-accent-hover`}>
        {busy ? 'Adding…' : `Add to ${mine.length > 1 ? 'proposal' : target?.name ?? 'proposal'}`}
      </button>
      {error ? <p role="alert" className="text-[12.5px] text-danger-fg">{error}</p> : null}
    </div>
  );
}
