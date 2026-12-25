import { createTranslator } from 'next-intl';
import { expect, it, vi } from 'vitest';
import messages from '../../../../messages/en.json';

vi.mock('next-intl/server', () => ({
  getTranslations: () => Promise.resolve(createTranslator({ locale: 'en-AU', messages })),
}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
  notFound: () => {
    throw new Error('not-found');
  },
}));
vi.mock('../../../../src/server/session.ts', () => ({
  requireSession: () =>
    Promise.resolve({
      kind: 'ok',
      session: { permissionKeys: ['promotions.promotion.manage'], csrfToken: 'c' },
    }),
}));
vi.mock('../../../../src/server/server-fetch.ts', () => ({ serverGet: vi.fn() }));
vi.mock('../../../../src/server/admin-shell.tsx', () => ({ AdminShell: () => null }));
vi.mock('../../../../src/promotions/form/promotion-form-page.tsx', () => ({
  PromotionFormPage: () => null,
}));

import NewPromotionPage from './page.tsx';

it('sends an address without a type to the list, where New promotion asks for it', async () => {
  for (const query of [{}, { type: 'NO_SUCH_TYPE' }]) {
    await expect(NewPromotionPage({ searchParams: Promise.resolve(query) })).rejects.toThrow(
      'redirect:/promotions',
    );
  }
});
