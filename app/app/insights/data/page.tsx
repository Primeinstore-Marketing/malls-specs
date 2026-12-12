import type { Metadata } from 'next';
import { Suspense } from 'react';
import { MallData } from '@/components/insights/MallData';

export const metadata: Metadata = { title: 'Mall data' };

export default function Page() {
  return (
    <Suspense>
      <MallData />
    </Suspense>
  );
}
