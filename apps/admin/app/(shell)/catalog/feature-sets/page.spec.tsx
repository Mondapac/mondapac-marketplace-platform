import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));

import OldFeatureSetPage from './[code]/page.tsx';
import OldFeatureSetsPage from './page.tsx';

describe('the old Attribute sets addresses', () => {
  it('send the list to the Attribute sets page, keeping ?id=', async () => {
    await expect(OldFeatureSetsPage({ searchParams: Promise.resolve({}) })).rejects.toThrow(
      'redirect:/catalog/attribute-sets',
    );
    await expect(
      OldFeatureSetsPage({ searchParams: Promise.resolve({ id: 'abc' }) }),
    ).rejects.toThrow('redirect:/catalog/attribute-sets?id=abc');
  });

  it('send one set to its new page', async () => {
    await expect(
      OldFeatureSetPage({ params: Promise.resolve({ code: 'pantry' }) }),
    ).rejects.toThrow('redirect:/catalog/attribute-sets/pantry');
  });
});
