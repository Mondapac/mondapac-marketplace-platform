import { MODULE_METADATA } from '@nestjs/common/constants';
import type { FactoryProvider } from '@nestjs/common';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { StorefrontModule } from '../storefront.module';
import { fakePlanPages } from './fake-plan-pages';
import { limitToOpen, openPages, openTargetPages } from './plan-pages';
import { PAGE_REPOSITORY, type PageRepository } from './ports/page.repository';
import { PLAN_PROGRAMS } from './ports/plan-programs';

describe.each(['AU', 'ZZ'] as const)('plan pages a buyer can open in market %s', (code) => {
  const buyer = testCallContext(testMarketContext(code, 'default'), 'anonymous');
  const setup = () => {
    const units = new FakeUnitOfWork();
    const plan = fakePlanPages();
    // Units do not nest: memberships opens its own.
    plan.state.onAsk = () => expect(units.open).toBe(0);
    return { plan, deps: plan.into({ unitOfWork: units, pages: {} as PageRepository }) };
  };

  it('keeps a published plan page only while a program on it is live', async () => {
    const { plan, deps } = setup();
    const keys = new Set(['help', 'club']);
    const closed = await openPages(deps, buyer, keys);
    expect([closed.has('help'), closed.has('club'), closed.has('about')]).toEqual([
      true,
      false,
      false,
    ]);
    plan.state.live = true;
    expect((await openPages(deps, buyer, keys)).has('club')).toBe(true);
    plan.state.published = false;
    expect((await openPages(deps, buyer, keys)).has('club')).toBe(false);
  });

  it('asks nothing about links to other pages', async () => {
    const { plan, deps } = setup();
    await openPages(deps, buyer, new Set(['help']));
    await openTargetPages(deps, buyer, [{ kind: 'info-page', key: 'help' }, { kind: 'category' }]);
    expect(plan.state.asked).toBe(0);
  });

  it('limits the facts of a unit to what was open before it', async () => {
    const { plan, deps } = setup();
    const targets = [{ kind: 'info-page', key: 'club' }];
    const facts = { publishedInfoPages: new Set(['club', 'help']), other: 1 };
    const limited = limitToOpen(facts, await openTargetPages(deps, buyer, targets));
    expect(limited.other).toBe(1);
    expect(limited.publishedInfoPages.has('club')).toBe(false);
    expect(limited.publishedInfoPages.has('help')).toBe(true);
    plan.state.live = true;
    expect(
      limitToOpen(facts, await openTargetPages(deps, buyer, targets)).publishedInfoPages.has(
        'club',
      ),
    ).toBe(true);
  });
});

describe('the wiring', () => {
  it('gives the programs to every use case that reads pages', () => {
    const providers = Reflect.getMetadata(
      MODULE_METADATA.PROVIDERS,
      StorefrontModule,
    ) as readonly FactoryProvider[];
    const readers = providers.filter((provider) => provider.inject?.includes(PAGE_REPOSITORY));
    expect(readers.length).toBeGreaterThan(20);
    // Without them a plan page would never be linked, and nothing would say why.
    expect(
      readers.flatMap(({ inject, provide }) =>
        inject!.includes(PLAN_PROGRAMS) ? [] : [(provide as { name?: string }).name ?? provide],
      ),
    ).toEqual([]);
  });
});
