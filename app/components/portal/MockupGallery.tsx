'use client';

import { fileUrl } from '@/lib/api';
import type { ProposalMockup } from '@/lib/portal/types';

/** A proposal's mock-ups: the client's brand on screens in the mall. Sales can take any off. */
export function MockupGallery({ mockups, onRemove }: { mockups: readonly ProposalMockup[]; onRemove?: (m: ProposalMockup) => void }) {
  return (
    <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      {mockups.map((m) => (
        <li key={m.id} className="flex flex-col gap-2 rounded-2xl bg-bg p-2.5 print:break-inside-avoid">
          <a href={fileUrl(m.key)} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-xl bg-bg-muted" style={{ aspectRatio: `${m.width} / ${m.height}` }}>
            {/* eslint-disable-next-line @next/next/no-img-element -- an uploaded picture on the API */}
            <img src={fileUrl(m.key)} alt={`Mock-up: ${m.title}`} loading="lazy" className="h-full w-full object-cover" />
          </a>
          <div className="flex items-center gap-2 px-1">
            <span className="min-w-0 flex-1 truncate text-body-sm font-semibold text-fg">{m.title}</span>
            {onRemove ? (
              <button type="button" onClick={() => onRemove(m)} className="shrink-0 text-body-sm font-semibold text-danger-fg hover:underline print:hidden">
                Remove
              </button>
            ) : null}
          </div>
        </li>
      ))}
    </ul>
  );
}
