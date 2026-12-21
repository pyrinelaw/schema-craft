import type { Metadata } from 'next';
import { ComponentRegistryClient } from '@/components/developer/ComponentRegistryClient';
import { getInspectedComponentRegistry } from '@/lib/registry-inspector';

export const metadata: Metadata = {
  title: 'Component Registry | SchemaCraft',
  description:
    'Read-only developer catalog of all 8 registered e-commerce components, Zod contracts, z.infer types, and defaultProps.',
};

export default function ComponentRegistryPage() {
  const components = getInspectedComponentRegistry();
  return <ComponentRegistryClient components={components} />;
}
