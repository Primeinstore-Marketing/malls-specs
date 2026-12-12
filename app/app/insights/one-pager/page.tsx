import type { Metadata } from 'next';
import { Suspense } from 'react';
import { MallOnePager } from '@/components/insights/MallOnePager';

export const metadata: Metadata = { title: 'Mall one-pager' };

export default function Page() {
  return (
    <Suspense>
      <MallOnePager />
    </Suspense>
  );
}
