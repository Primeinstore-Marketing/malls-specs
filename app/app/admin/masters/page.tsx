import type { Metadata } from 'next';
import { MastersAdmin } from '@/components/admin/MastersAdmin';

export const metadata: Metadata = { title: 'PSD masters' };

export default function Page() {
  return <MastersAdmin />;
}
