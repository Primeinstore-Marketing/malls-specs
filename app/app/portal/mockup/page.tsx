import type { Metadata } from 'next';
import { MockupMaker } from '@/components/portal/MockupMaker';

export const metadata: Metadata = { title: 'New mock-up' };

export default function Page() {
  return <MockupMaker />;
}
