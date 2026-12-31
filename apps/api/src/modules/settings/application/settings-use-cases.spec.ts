import type { LiveCourierSwitches } from '../../../platform/market-config/courier-switches';
import { ChangeCourierSwitches } from './use-cases/change-courier-switches.use-case';
import { ViewCourierSwitches } from './use-cases/view-courier-switches.use-case';
import {
  SETTINGS_AGENTS_MANAGE,
  SETTINGS_AGENTS_VIEW,
  SETTINGS_BUSINESS_DETAILS_MANAGE,
  SETTINGS_BUSINESS_DETAILS_VIEW,
  SETTINGS_STOREFRONT_LISTING_MANAGE,
  SETTINGS_FOOD_DATA_MANAGE,
  SETTINGS_FOOD_DATA_VIEW,
  SETTINGS_STOREFRONT_LISTING_VIEW,
} from '../contracts/permissions';
import { loosensAgents } from './settings-flow';
import { Logger } from '@nestjs/common';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { RecordingReview } from '../../../../test/support/system-request-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { AccessDecision, StepUpProofConsumer } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import {
  NUMBER_SETTING_TARGET_IDS,
  SETTING_TARGET_IDS,
  SETTINGS_AUDIT_ACTIONS,
  TEXT_SETTING_TARGET_IDS,
} from '../domain/audit';
import type {
  MarketSettingChange,
  MarketSettingHistoryRecord,
  MarketSettingRecord,
  MarketSettingRepository,
} from './ports/market-setting.repository';
import type { SettingsDependencies } from './settings-dependencies';
import {
  REVIEWS_CODES,
  SETTING_DEFINITIONS,
  SOCIAL_CODES,
  BUSINESS_CODES,
  STOREFRONT_LISTING_CODES,
  ADMIN_ALERT_KINDS,
  FOOD_DATA_CODES,
  FOOD_TEXT_CODES,
} from '../domain/definitions';
import { readSettingValue, SETTING_SUBJECT_KIND } from './settings-flow';
import type { ContentWordsDependencies } from './content-blocked-words';
import { AddContentBlockedWords } from './use-cases/add-content-blocked-words.use-case';
import { ChangeBlockedWordCategory } from './use-cases/change-blocked-word-category.use-case';
import { CountContentBlockedWords } from './use-cases/count-content-blocked-words.use-case';
import { ExportContentBlockedWords } from './use-cases/export-content-blocked-words.use-case';
import { ImportContentBlockedWords } from './use-cases/import-content-blocked-words.use-case';
import { ListContentBlockedWords } from './use-cases/list-content-blocked-words.use-case';
import { MakeBlockedWordCategory } from './use-cases/make-blocked-word-category.use-case';
import { MoveContentBlockedWords } from './use-cases/move-content-blocked-words.use-case';
import { RemoveContentBlockedWords } from './use-cases/remove-content-blocked-words.use-case';
import { TestBlockedText } from './use-cases/test-blocked-text.use-case';
import { ViewBlockedWordCategories } from './use-cases/view-blocked-word-categories.use-case';
import { ensureStarterCategories } from './blocked-words-list';
import { MemoryBlockedWords } from './testing/memory-blocked-words';
import { SettingsReverter } from './settings-reverter';
import { SettingsFacadeImplementation } from '../presentation/settings.facade';
import { ChangeAiSetting } from './use-cases/change-ai-setting.use-case';
import { ChangeCartModeSetting } from './use-cases/change-cart-mode-setting.use-case';
import { ChangeListPagingSetting } from './use-cases/change-list-paging-setting.use-case';
import { ReadAiDescriptionWriter } from './use-cases/read-ai-description-writer.use-case';
import { ReadCartMode } from './use-cases/read-cart-mode.use-case';
import { ReadStoreHoursLimits } from './use-cases/read-store-hours-limits.use-case';
import { ReadOfferQueueBacklogLimits } from './use-cases/read-offer-queue-backlog-limits.use-case';
import { ReadListPaging } from './use-cases/read-list-paging.use-case';
import { ChangeMonthlyRevenueTargetSetting } from './use-cases/change-monthly-revenue-target-setting.use-case';
import { ReadMonthlyRevenueTarget } from './use-cases/read-monthly-revenue-target.use-case';
import { ViewMonthlyRevenueTargetSetting } from './use-cases/view-monthly-revenue-target-setting.use-case';
import { ViewAiSettings } from './use-cases/view-ai-settings.use-case';
import { ChangeOfferReviewSettings } from './use-cases/change-offer-review-settings.use-case';
import { ViewOfferReviewSettings } from './use-cases/view-offer-review-settings.use-case';
import { ChangeOfferReviewEmergencyStop } from './use-cases/change-offer-review-emergency-stop.use-case';
import { ViewOfferReviewEmergencyStop } from './use-cases/view-offer-review-emergency-stop.use-case';
import { ReadOfferReviewPolicy as ReadPolicyForStop } from './use-cases/read-offer-review-policy.use-case';
import { ViewCartModeSetting } from './use-cases/view-cart-mode-setting.use-case';
import { ViewListPagingSetting } from './use-cases/view-list-paging-setting.use-case';
import { ChangeAiGatewayEmergencyStop } from './use-cases/change-ai-gateway-emergency-stop.use-case';
import { ChangeAiGatewayLimits } from './use-cases/change-ai-gateway-limits.use-case';
import { ViewAiGatewaySettings } from './use-cases/view-ai-gateway-settings.use-case';
import { SettingsAiGatewayControls } from './ai-gateway-controls-reader';
import { SettingsMailCompanyDetails } from './mail-company-details-reader';
import { NO_CAPS, NO_MODEL_LISTS } from '../../../platform/ai/gateway-controls';
import type { AiModelChoices, ModelChoiceProblem } from '../../../platform/ai/model-choices';
import { ChangeAiModels } from './use-cases/change-ai-models.use-case';
import { ChangeAiInHouse } from './use-cases/change-ai-in-house.use-case';
import { ViewAiInHouse } from './use-cases/view-ai-in-house.use-case';
import type { InHouseRollbackStatusRead } from '../../../platform/ai/own-model/in-house-rollback-status';
import type { InHouseTaskPage } from '../../../platform/ai/model-choices';
import { ChangeAiCapabilities } from './use-cases/change-ai-capabilities.use-case';
import { RevertAiGatewaySetting } from './use-cases/revert-ai-gateway-setting.use-case';
import { RevertAiModelsSetting } from './use-cases/revert-ai-models-setting.use-case';
import { ViewAiGatewayHistory } from './use-cases/view-ai-gateway-history.use-case';
import { ViewAiModelsHistory } from './use-cases/view-ai-models-history.use-case';
import { ViewAiModels } from './use-cases/view-ai-models.use-case';
import { ChangeOrderAcceptanceSettings } from './use-cases/change-order-acceptance-settings.use-case';
import { ChangeAgentsSettings } from './use-cases/change-agents-settings.use-case';
import { ViewAgentsSettings } from './use-cases/view-agents-settings.use-case';
import { AGENTS_SAFE_SETTINGS } from './use-cases/read-agents-settings.use-case';
import { ReadAgentsSettings } from './use-cases/read-agents-settings.use-case';
import { ReadAgentsSettingsSystem } from './use-cases/read-agents-settings-system.use-case';
import { ReadOrderAcceptance } from './use-cases/read-order-acceptance.use-case';
import { ReadPublicOrderAcceptance } from './use-cases/read-public-order-acceptance.use-case';
import { ChangeSocialMediaSettings } from './use-cases/change-social-media-settings.use-case';
import { ViewSocialMediaSettings } from './use-cases/view-social-media-settings.use-case';
import { ChangeBusinessDetails } from './use-cases/change-business-details.use-case';
import { ChangeSellerSignUpSetting } from './use-cases/change-seller-sign-up-setting.use-case';
import { ReadSellerRemindersSystem } from './use-cases/read-seller-reminders-system.use-case';
import { ReadSellerAnswerDays } from './use-cases/read-seller-answer-days.use-case';
import { ViewSellerSignUpSetting } from './use-cases/view-seller-sign-up-setting.use-case';
import { sellerSignUpPageOf } from './seller-sign-up-switch';
import { ViewBusinessDetails } from './use-cases/view-business-details.use-case';
import { ReadPublicFooterDetails } from './use-cases/read-public-footer-details.use-case';
import { ViewOrderAlertsSettings } from './use-cases/view-order-alerts-settings.use-case';
import { ChangeOrderAlertsSettings } from './use-cases/change-order-alerts-settings.use-case';
import { ReadOrderAlerts } from './use-cases/read-order-alerts.use-case';
import { ReadOrderAlertsSystem } from './use-cases/read-order-alerts-system.use-case';
import { ViewAdminAlertsSettings } from './use-cases/view-admin-alerts-settings.use-case';
import { ChangeAdminAlertsSettings } from './use-cases/change-admin-alerts-settings.use-case';
import { ReadAdminAlerts } from './use-cases/read-admin-alerts.use-case';
import { ChangeStorefrontListingSettings } from './use-cases/change-storefront-listing-settings.use-case';
import {
  ChangeFoodDataSettings,
  checkFoodData,
} from './use-cases/change-food-data-settings.use-case';
import {
  ViewFoodDataSettings,
  labelReadStatus,
} from './use-cases/view-food-data-settings.use-case';
import { ReadSignInMethods } from './use-cases/read-sign-in-methods.use-case';
import { ChangeSignInMethods } from './use-cases/change-sign-in-methods.use-case';
import { ViewSignInMethods } from './use-cases/view-sign-in-methods.use-case';
import { ReadFoodDataSettings } from './use-cases/read-food-data-settings.use-case';
import { ReadFoodDataSettingsSystem } from './use-cases/read-food-data-settings-system.use-case';
import { ReadPublicStorefrontListing } from './use-cases/read-public-storefront-listing.use-case';
import { ViewStorefrontListingSettings } from './use-cases/view-storefront-listing-settings.use-case';
import { ViewOrderAcceptanceSettings } from './use-cases/view-order-acceptance-settings.use-case';
import { ViewReviewsSettings } from './use-cases/view-reviews-settings.use-case';
import { ChangeReviewsSettings } from './use-cases/change-reviews-settings.use-case';
import { ChangeReviewsEmergencyStop } from './use-cases/change-reviews-emergency-stop.use-case';
import { ReadReviewsSettings } from './use-cases/read-reviews-settings.use-case';
import { ReadReviewsSettingsSystem } from './use-cases/read-reviews-settings-system.use-case';
import { ViewReviewsHistory } from './use-cases/view-reviews-history.use-case';
import { reviewsDefaultOf } from './reviews-defaults';
import { storeHoursDefaultOf } from './store-hours-defaults';
import { AddReviewsBlockedWords } from './use-cases/add-reviews-blocked-words.use-case';
import { RemoveReviewsBlockedWord } from './use-cases/remove-reviews-blocked-word.use-case';
import { ViewReviewsBlockedWords } from './use-cases/view-reviews-blocked-words.use-case';
import { ReadReviewsBlockedWords } from './use-cases/read-reviews-blocked-words.use-case';
import type { BlockedWordsDependencies } from './reviews-blocked-words';
import type { OutboxWriter } from '../../../platform/events/outbox-writer';
import { LiveBlockedWords } from '../../../platform/content-filter/live-blocked-words';
import { ContentFilter } from '../../../platform/content-filter/content-filter';
import { CachedBlockedWords } from '../infrastructure/cached-blocked-words';
import { SeedBlockedWords } from './use-cases/seed-blocked-words.use-case';
import type { SeedBlockedWordsDependencies } from './blocked-words-list';

// The settings store in memory on both Market fixtures: the default in force before any change,
// a change with its version, history and one audit row, a stale version, a repeat that changes
// nothing, a value outside the definition, acting-as, one Market never seeing another's value, and
// the safe value when the store cannot be read.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-11-01T10:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xad);
const ACTIONS = new Set<string>(SETTINGS_AUDIT_ACTIONS.map((a) => a.action));

class RecordingAudit implements AuditWriter {
  readonly entries: AuditEntry[] = [];
  record(_context: CallContext, entry: AuditEntry): Promise<void> {
    if (!ACTIONS.has(entry.action)) throw new Error(`audit: unknown action ${entry.action}`);
    this.entries.push(entry);
    return Promise.resolve();
  }
}

/** Rows keyed by Market and code, as the table keys them; `history` is the insert-only table. */
class MemorySettings implements MarketSettingRepository {
  readonly rows = new Map<string, MarketSettingRecord>();
  readonly written: MarketSettingChange[] = [];
  /** The Market of each row of {@link written}. */
  readonly writtenIn: string[] = [];
  /** The page locks taken, in order. */
  readonly locked: string[] = [];
  failReads = false;
  private key = (market: MarketContext, code: string) => `${market.marketId}/${code}`;

  list(market: MarketContext): Promise<readonly MarketSettingRecord[]> {
    if (this.failReads) return Promise.reject(new Error('store down'));
    return Promise.resolve(
      [...this.rows.entries()]
        .filter(([key]) => key.startsWith(`${market.marketId}/`))
        .map(([, row]) => row),
    );
  }
  find(market: MarketContext, code: string): Promise<MarketSettingRecord | null> {
    if (this.failReads) return Promise.reject(new Error('store down'));
    return Promise.resolve(this.rows.get(this.key(market, code)) ?? null);
  }
  lockPage(market: MarketContext, page: string): Promise<void> {
    this.locked.push(`${market.marketId}/${page}`);
    return Promise.resolve();
  }
  apply(market: MarketContext, change: MarketSettingChange): Promise<boolean> {
    const current = this.rows.get(this.key(market, change.code));
    if ((current?.version ?? 0) !== change.version - 1) return Promise.resolve(false);
    this.rows.set(this.key(market, change.code), {
      code: change.code,
      value: change.value,
      version: change.version,
      updatedAt: change.changedAt,
      updatedBy: change.changedBy,
    });
    this.written.push(change);
    this.writtenIn.push(market.marketId);
    return Promise.resolve(true);
  }
  private historyRows(market: MarketContext, code: string): MarketSettingHistoryRecord[] {
    return this.written
      .filter((row, index) => this.writtenIn[index] === market.marketId && row.code === code)
      .map((row) => ({
        code: row.code,
        version: row.version,
        previousValue: row.previousValue,
        value: row.value,
        changedAt: row.changedAt,
        changedBy: row.changedBy,
        note: row.note,
      }));
  }
  history(
    market: MarketContext,
    code: string,
    limit: number,
    beforeVersion?: number,
  ): Promise<readonly MarketSettingHistoryRecord[]> {
    if (this.failReads) return Promise.reject(new Error('store down'));
    const rows = this.historyRows(market, code)
      .filter((row) => beforeVersion === undefined || row.version < beforeVersion)
      .sort((a, b) => b.version - a.version);
    return Promise.resolve(rows.slice(0, limit));
  }
  historyVersion(
    market: MarketContext,
    code: string,
    version: number,
  ): Promise<MarketSettingHistoryRecord | null> {
    if (this.failReads) return Promise.reject(new Error('store down'));
    return Promise.resolve(
      this.historyRows(market, code).find((row) => row.version === version) ?? null,
    );
  }
}

/** The outbox in memory: the events appended, in order. */
class RecordingOutbox implements OutboxWriter {
  readonly events: { type: string; aggregateVersion: number; payload: unknown }[] = [];
  append(_context: CallContext, events: Parameters<OutboxWriter['append']>[1]): Promise<void> {
    for (const event of events) {
      this.events.push({
        type: event.type,
        aggregateVersion: event.aggregateVersion,
        payload: event.payload,
      });
    }
    return Promise.resolve();
  }
}

describe.each([['AU'], ['ZZ']] as const)('settings store in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  let gate: ReturnType<typeof createUseCaseGate>;
  let store: MemorySettings;
  let audit: RecordingAudit;
  let deps: SettingsDependencies;
  let review: RecordingReview;
  /** The step-up proofs spent, and whether the admin has a fresh one left. */
  let spentProofs: string[];
  let proofLeft: boolean;
  const stepUp: StepUpProofConsumer = {
    consume: (_context: CallContext, actionKey: string) => {
      if (!proofLeft) return Promise.resolve(err({ code: 'second-factor.required', actionKey }));
      spentProofs.push(actionKey);
      return Promise.resolve(ok({ sessionId: id<'Session'>(0x99), verifiedAt: T0 }));
    },
  };

  const adminCtx = () =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ADMIN,
        sessionId: id<'Session'>(0x62),
        sellerId: null,
      }),
      'settings-admin-abcd',
    );
  const sellerCtx = () =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'seller',
        accountId: id<'Account'>(0x5a),
        sessionId: id<'Session'>(0x63),
        sellerId: id<'Seller'>(0x5e1),
      }),
      'settings-seller-abcd',
    );
  const anonymous = testCallContext(market, 'anonymous', 'settings-anon-abcd');
  const actingAs = (context: CallContext) =>
    ({
      ...context,
      actor: { ...context.actor, actingAs: { adminAccountId: ADMIN } },
    }) as unknown as CallContext;
  const change = (input: Record<string, unknown>, context = adminCtx()) =>
    new ChangeListPagingSetting(gate, deps).execute(context, input);

  beforeEach(() => {
    gate = createUseCaseGate(markets, {
      check: (): Promise<AccessDecision> => Promise.resolve({ allowed: true }),
    });
    store = new MemorySettings();
    audit = new RecordingAudit();
    review = new RecordingReview();
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      settings: store,
      audit,
      clock: new FixedClock(T0),
      review,
      stepUp,
    };
    spentProofs = [];
    proofLeft = true;
  });

  it('shows the default (page numbers, version 0) before any change', async () => {
    const view = await new ViewListPagingSetting(gate, deps).execute(adminCtx(), {});
    expect(view.ok && view.value).toEqual([
      {
        code: 'list-paging',
        value: 'pages',
        version: 0,
        updatedAt: null,
        review: { reviewed: false, risk: 'low' },
      },
    ]);
    const paging = await new ReadListPaging(gate, deps).execute(sellerCtx(), {});
    expect(paging.ok && paging.value).toBe('pages');
  });

  it('changes a setting from the version seen, with history and one audit row', async () => {
    const first = await change({ code: 'list-paging', value: 'prev-next', expectedVersion: 0 });
    expect(first.ok && first.value).toMatchObject({ value: 'prev-next', version: 1 });
    expect(store.written).toEqual([
      expect.objectContaining({ code: 'list-paging', previousValue: null, value: 'prev-next' }),
    ]);
    expect(audit.entries).toHaveLength(1);
    expect(audit.entries[0]).toMatchObject({
      action: 'settings.market-setting.changed',
      before: { value: 'pages' },
      after: { value: 'prev-next', version: 1 },
    });
    const second = await change({ code: 'list-paging', value: 'pages', expectedVersion: 1 });
    expect(second.ok && second.value.version).toBe(2);
    expect(store.written[1]).toMatchObject({ previousValue: 'prev-next', version: 2 });
    const paging = await new ReadListPaging(gate, deps).execute(adminCtx(), {});
    expect(paging.ok && paging.value).toBe('pages');
  });

  it('refuses a stale version and changes nothing', async () => {
    await change({ code: 'list-paging', value: 'prev-next', expectedVersion: 0 });
    const stale = await change({ code: 'list-paging', value: 'pages', expectedVersion: 0 });
    expect(!stale.ok && stale.error.code).toBe('settings.conflict');
    expect(store.written).toHaveLength(1);
    expect(audit.entries).toHaveLength(1);
  });

  it('ignores a repeat of the value in force: no history, no audit row, same version', async () => {
    const repeat = await change({ code: 'list-paging', value: 'pages', expectedVersion: 0 });
    expect(repeat.ok && repeat.value).toMatchObject({ value: 'pages', version: 0 });
    expect(store.written).toHaveLength(0);
    expect(audit.entries).toHaveLength(0);
  });

  it.each([
    ['an unknown code', { code: 'nope', value: 'pages', expectedVersion: 0 }, 'code'],
    [
      'a value outside the definition',
      { code: 'list-paging', value: 'x', expectedVersion: 0 },
      'value',
    ],
    ['a missing version', { code: 'list-paging', value: 'pages' }, 'expectedVersion'],
    [
      'a negative version',
      { code: 'list-paging', value: 'pages', expectedVersion: -1 },
      'expectedVersion',
    ],
  ])('refuses %s', async (_name, input, path) => {
    const result = await change(input);
    expect(!result.ok && result.error.code).toBe('validation.failed');
    const fields = !result.ok && 'fields' in result.error ? result.error.fields : [];
    expect(fields.map((field) => field.path)).toContain(path);
    expect(store.written).toHaveLength(0);
  });

  it('refuses a change by anyone but an admin and in an acting-as session', async () => {
    const input = { code: 'list-paging', value: 'prev-next', expectedVersion: 0 };
    for (const context of [sellerCtx(), anonymous, actingAs(adminCtx())]) {
      const result = await change(input, context);
      expect(result.ok).toBe(false);
    }
    expect(store.written).toHaveLength(0);
  });

  it('keeps one Market from seeing the value of another', async () => {
    await change({ code: 'list-paging', value: 'prev-next', expectedVersion: 0 });
    const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
    expect(await store.find(other, 'list-paging')).toBeNull();
    expect((await store.list(other)).length).toBe(0);
  });

  it('answers the safe value (Previous and Next) when the store cannot be read', async () => {
    await change({ code: 'list-paging', value: 'pages', expectedVersion: 0 });
    store.failReads = true;
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      const paging = await new ReadListPaging(gate, deps).execute(sellerCtx(), {});
      expect(paging.ok && paging.value).toBe('prev-next');
      // The fall-back is never silent: one structured line names the setting and the Market,
      // and carries no error text.
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]?.[0]).toMatchObject({
        msg: 'settings.read-fell-back-to-safe-value',
        code: 'list-paging',
        reason: 'store-unreadable',
        marketId: code,
      });
    } finally {
      warn.mockRestore();
    }
  });

  describe('Cart mode', () => {
    const changeCart = (input: Record<string, unknown>, context = adminCtx()) =>
      new ChangeCartModeSetting(gate, deps).execute(context, input);
    const viewCart = (context = adminCtx()) =>
      new ViewCartModeSetting(gate, deps).execute(context, {});

    it('is multi-store at version 0 before any change, and shows only its own setting', async () => {
      const view = await viewCart();
      expect(view.ok && view.value).toEqual([
        {
          code: 'cart-mode',
          value: 'multi-store',
          version: 0,
          updatedAt: null,
          review: { reviewed: false, risk: 'low' },
        },
      ]);
    });

    it('changes from the version seen, with history and one audit row naming before and after', async () => {
      const first = await changeCart({
        code: 'cart-mode',
        value: 'single-store',
        expectedVersion: 0,
      });
      expect(first.ok && first.value).toMatchObject({ value: 'single-store', version: 1 });
      expect(store.written).toEqual([
        expect.objectContaining({
          code: 'cart-mode',
          previousValue: null,
          value: 'single-store',
          changedBy: ADMIN,
        }),
      ]);
      expect(audit.entries).toHaveLength(1);
      expect(audit.entries[0]).toMatchObject({
        action: 'settings.market-setting.changed',
        targetId: 'cart-mode',
        before: { value: 'multi-store' },
        after: { value: 'single-store', version: 1 },
      });
      const view = await viewCart();
      expect(view.ok && view.value[0]).toMatchObject({ value: 'single-store', version: 1 });
      const back = await changeCart({
        code: 'cart-mode',
        value: 'multi-store',
        expectedVersion: 1,
      });
      expect(back.ok && back.value.version).toBe(2);
      expect(store.written[1]).toMatchObject({ previousValue: 'single-store', version: 2 });
    });

    it('refuses a stale version, a repeat changes nothing, bad input is refused', async () => {
      await changeCart({ code: 'cart-mode', value: 'single-store', expectedVersion: 0 });
      const stale = await changeCart({
        code: 'cart-mode',
        value: 'multi-store',
        expectedVersion: 0,
      });
      expect(!stale.ok && stale.error.code).toBe('settings.conflict');
      const repeat = await changeCart({
        code: 'cart-mode',
        value: 'single-store',
        expectedVersion: 1,
      });
      expect(repeat.ok && repeat.value.version).toBe(1);
      for (const input of [
        { code: 'cart-mode', value: 'both', expectedVersion: 1 },
        { code: 'list-paging', value: 'pages', expectedVersion: 0 },
        { code: 'cart-mode', value: 'multi-store' },
      ]) {
        const result = await changeCart(input);
        expect(!result.ok && result.error.code).toBe('validation.failed');
      }
      expect(store.written).toHaveLength(1);
      expect(audit.entries).toHaveLength(1);
    });

    it('refuses a change by a seller, an anonymous caller and an acting-as session', async () => {
      const input = { code: 'cart-mode', value: 'single-store', expectedVersion: 0 };
      for (const context of [sellerCtx(), anonymous, actingAs(adminCtx())]) {
        expect((await changeCart(input, context)).ok).toBe(false);
      }
      expect(store.written).toHaveLength(0);
    });

    it('answers the mode through the facade to a guest, a customer and a panel user', async () => {
      const facade = new SettingsFacadeImplementation(
        new ReadAiDescriptionWriter(gate, deps),
        new ReadCartMode(gate, deps),
        new ReadMonthlyRevenueTarget(gate, deps),
      );
      for (const context of [anonymous, sellerCtx(), adminCtx()]) {
        expect(await facade.cartMode(context)).toBe('multi-store');
      }
      await changeCart({ code: 'cart-mode', value: 'single-store', expectedVersion: 0 });
      for (const context of [anonymous, sellerCtx(), adminCtx()]) {
        expect(await facade.cartMode(context)).toBe('single-store');
      }
      const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
      expect(await store.find(other, 'cart-mode')).toBeNull();
    });

    it('answers multi-store when the store cannot be read or the read throws', async () => {
      await changeCart({ code: 'cart-mode', value: 'single-store', expectedVersion: 0 });
      store.failReads = true;
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      try {
        const facade = new SettingsFacadeImplementation(
          new ReadAiDescriptionWriter(gate, deps),
          new ReadCartMode(gate, deps),
          new ReadMonthlyRevenueTarget(gate, deps),
        );
        expect(await facade.cartMode(anonymous)).toBe('multi-store');
      } finally {
        warn.mockRestore();
      }
      const throwing = new SettingsFacadeImplementation(
        { execute: () => Promise.reject(new Error('boom')) } as unknown as ReadAiDescriptionWriter,
        { execute: () => Promise.reject(new Error('boom')) } as unknown as ReadCartMode,
        { execute: () => Promise.reject(new Error('boom')) } as unknown as ReadMonthlyRevenueTarget,
      );
      expect(await throwing.cartMode(anonymous)).toBe('multi-store');
    });

    it('keeps one Market from seeing the value of another', async () => {
      await changeCart({ code: 'cart-mode', value: 'single-store', expectedVersion: 0 });
      const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
      expect(await store.find(other, 'cart-mode')).toBeNull();
    });
  });

  describe('AI description writer', () => {
    const changeAi = (input: Record<string, unknown>, context = adminCtx()) =>
      new ChangeAiSetting(gate, deps).execute(context, input);
    const facade = () =>
      new SettingsFacadeImplementation(
        new ReadAiDescriptionWriter(gate, deps),
        new ReadCartMode(gate, deps),
        new ReadMonthlyRevenueTarget(gate, deps),
      );

    it('is off before any change, for the admin view and the facade', async () => {
      const view = await new ViewAiSettings(gate, deps).execute(adminCtx(), {});
      expect(view.ok && view.value).toEqual([
        {
          code: 'ai-description-writer',
          value: 'off',
          version: 0,
          updatedAt: null,
          review: { reviewed: false, risk: 'low' },
        },
      ]);
      expect(await facade().aiDescriptionWriter(sellerCtx())).toEqual({ enabled: false });
    });

    it('switches on with history and one audit row', async () => {
      const on = await changeAi({ code: 'ai-description-writer', value: 'on', expectedVersion: 0 });
      expect(on.ok && on.value).toMatchObject({ value: 'on', version: 1 });
      expect(audit.entries.map((entry) => entry.targetId)).toEqual(['ai-description-writer']);
      expect(audit.entries[0]).toMatchObject({
        action: 'settings.market-setting.changed',
        before: { value: 'off' },
        after: { value: 'on', version: 1 },
      });
      expect(await facade().aiDescriptionWriter(sellerCtx())).toEqual({ enabled: true });
    });

    it('treats a stored row of the removed tier setting as gone: never shown, changed, read or restored (G4d1)', async () => {
      // A row saved before G4d1 stays in the store (no setting is deleted, ADR-0026 decision 4).
      store.rows.set(`${market.marketId}/ai-description-writer-tier`, {
        code: 'ai-description-writer-tier',
        value: 'balanced',
        version: 1,
        updatedAt: T0,
        updatedBy: ADMIN,
      });
      const view = await new ViewAiSettings(gate, deps).execute(adminCtx(), {});
      expect(view.ok && view.value.map((setting) => setting.code)).toEqual([
        'ai-description-writer',
      ]);
      expect(await facade().aiDescriptionWriter(sellerCtx())).toEqual({ enabled: false });
      const change = await changeAi({
        code: 'ai-description-writer-tier',
        value: 'fast',
        expectedVersion: 1,
      });
      expect(change).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'code', code: 'value' }] },
      });
      const reverter = new SettingsReverter(deps);
      expect(
        await reverter.revert(adminCtx(), {
          requestId: id<'SystemRequest'>(0x5e4),
          subjectRef: 'ai-description-writer-tier',
          before: { value: 'fast' },
          after: { value: 'balanced' },
        }),
      ).toBe('gone');
      expect(await reverter.describe(adminCtx(), ['ai-description-writer-tier'])).toEqual(
        new Map(),
      );
      expect(store.written).toHaveLength(0);
      expect(audit.entries).toHaveLength(0);
    });

    it('refuses a code that is not an AI setting, and a value outside the definition', async () => {
      for (const input of [
        { code: 'cart-mode', value: 'single-store', expectedVersion: 0 },
        { code: 'ai-description-writer', value: 'yes', expectedVersion: 0 },
        { code: 'ai-description-writer-tier', value: 'balanced', expectedVersion: 0 },
      ]) {
        const result = await changeAi(input);
        expect(!result.ok && result.error.code).toBe('validation.failed');
      }
      expect(store.written).toHaveLength(0);
    });

    it('refuses a change by a seller, an anonymous caller and an acting-as session', async () => {
      const input = { code: 'ai-description-writer', value: 'on', expectedVersion: 0 };
      for (const context of [sellerCtx(), anonymous, actingAs(adminCtx())]) {
        expect((await changeAi(input, context)).ok).toBe(false);
      }
      expect(store.written).toHaveLength(0);
    });

    it('keeps the switch of one Market from turning the writer on in another', async () => {
      await changeAi({ code: 'ai-description-writer', value: 'on', expectedVersion: 0 });
      const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
      expect(await store.find(other, 'ai-description-writer')).toBeNull();
    });

    it('is off when the store cannot be read, and the facade never throws', async () => {
      await changeAi({ code: 'ai-description-writer', value: 'on', expectedVersion: 0 });
      store.failReads = true;
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      try {
        expect(await facade().aiDescriptionWriter(sellerCtx())).toEqual({ enabled: false });
      } finally {
        warn.mockRestore();
      }
      const throwing = new SettingsFacadeImplementation(
        { execute: () => Promise.reject(new Error('boom')) } as unknown as ReadAiDescriptionWriter,
        { execute: () => Promise.reject(new Error('boom')) } as unknown as ReadCartMode,
        { execute: () => Promise.reject(new Error('boom')) } as unknown as ReadMonthlyRevenueTarget,
      );
      expect(await throwing.aiDescriptionWriter(sellerCtx())).toEqual({ enabled: false });
    });
  });

  describe('review in System requests (area marketplace)', () => {
    const revert = (request: { before: unknown; after: unknown }, context = adminCtx()) =>
      new SettingsReverter(deps).revert(context, {
        requestId: id<'SystemRequest'>(0x5e1),
        subjectRef: 'list-paging',
        before: request.before as Record<string, string>,
        after: request.after as Record<string, string>,
      });

    it('opens nothing and needs no note where the Market does not review the area', async () => {
      const saved = await change({ code: 'list-paging', value: 'prev-next', expectedVersion: 0 });
      expect(saved.ok && saved.value).toMatchObject({
        version: 1,
        review: { reviewed: false, risk: 'low' },
        request: null,
      });
      expect(review.asked).toEqual(['marketplace']);
      expect(review.opened).toHaveLength(0);
    });

    it('opens a review with the values before and after and the note, and names the request', async () => {
      review.review('marketplace', 'medium');
      const view = await new ViewListPagingSetting(gate, deps).execute(adminCtx(), {});
      expect(view.ok && view.value[0]?.review).toEqual({ reviewed: true, risk: 'medium' });
      const saved = await change({
        code: 'list-paging',
        value: 'prev-next',
        expectedVersion: 0,
        note: 'Shorter pages for phones',
      });
      expect(saved.ok && saved.value).toMatchObject({
        value: 'prev-next',
        version: 1,
        review: { reviewed: true, risk: 'medium' },
        request: { number: 1 },
      });
      expect(review.opened).toEqual([
        {
          area: 'marketplace',
          subjectKind: SETTING_SUBJECT_KIND,
          subjectRef: 'list-paging',
          before: { value: 'pages' },
          after: { value: 'prev-next' },
          note: 'Shorter pages for phones',
        },
      ]);
    });

    it('refuses the change when the reviewed area gets no note, and a repeat opens nothing', async () => {
      review.review('marketplace');
      const missing = await change({ code: 'list-paging', value: 'prev-next', expectedVersion: 0 });
      expect(!missing.ok && missing.error).toEqual({
        code: 'validation.failed',
        fields: [{ path: 'note', code: 'required' }],
      });
      expect(review.opened).toHaveLength(0);
      const repeat = await new ChangeCartModeSetting(gate, deps).execute(adminCtx(), {
        code: 'cart-mode',
        value: 'multi-store',
        expectedVersion: 0,
      });
      expect(repeat.ok && repeat.value.request).toBeNull();
      expect(review.opened).toHaveLength(0);
    });

    it('answers the recorder refusal as its own', async () => {
      review.failNext = true;
      const refused = await change({ code: 'list-paging', value: 'prev-next', expectedVersion: 0 });
      expect(!refused.ok && refused.error.code).toBe('access.denied');
    });

    it('restores the value before while the setting still holds the value after', async () => {
      await change({ code: 'list-paging', value: 'prev-next', expectedVersion: 0 });
      audit.entries.length = 0;
      expect(await revert({ before: { value: 'pages' }, after: { value: 'prev-next' } })).toBe(
        'reverted',
      );
      expect(await store.find(market, 'list-paging')).toMatchObject({
        value: 'pages',
        version: 2,
        updatedBy: ADMIN,
      });
      expect(store.written[1]).toMatchObject({ previousValue: 'prev-next', value: 'pages' });
      expect(audit.entries).toEqual([
        expect.objectContaining({
          action: 'settings.market-setting.changed',
          targetId: 'list-paging',
          before: { value: 'prev-next' },
          after: { value: 'pages', version: 2 },
        }),
      ]);
      // The revert opens no new review.
      expect(review.opened).toHaveLength(0);
    });

    it('reviews the AI settings at high risk, and never switches the writer back on by a revert', async () => {
      review.review('marketplace');
      const changeAi = (input: Record<string, unknown>) =>
        new ChangeAiSetting(gate, deps).execute(adminCtx(), { ...input, note: 'AI review' });
      await changeAi({ code: 'ai-description-writer', value: 'on', expectedVersion: 0 });
      await changeAi({ code: 'ai-description-writer', value: 'off', expectedVersion: 1 });
      expect(review.opened.map((opened) => opened.risk)).toEqual(['high', 'high']);
      const reverter = new SettingsReverter(deps);
      const revertAi = (subjectRef: string, before: string, after: string) =>
        reverter.revert(adminCtx(), {
          requestId: id<'SystemRequest'>(0x5e3),
          subjectRef,
          before: { value: before },
          after: { value: after },
        });
      // Rejecting the "off" would switch AI on: refused, the writer stays off.
      expect(await revertAi('ai-description-writer', 'on', 'off')).toBe('not-permitted');
      expect(await store.find(market, 'ai-description-writer')).toMatchObject({ value: 'off' });
      // Switching AI off again through a revert is allowed (the fail-closed direction).
      await changeAi({ code: 'ai-description-writer', value: 'on', expectedVersion: 2 });
      expect(await revertAi('ai-description-writer', 'off', 'on')).toBe('reverted');
      expect(await store.find(market, 'ai-description-writer')).toMatchObject({ value: 'off' });
      // A list setting is never reviewed above the area's risk.
      await change({ code: 'list-paging', value: 'prev-next', expectedVersion: 0, note: 'x' });
      expect(review.opened.at(-1)?.risk).toBeUndefined();
    });

    it('restores over the default when the setting has no row yet, as version 1', async () => {
      expect(await revert({ before: { value: 'prev-next' }, after: { value: 'pages' } })).toBe(
        'reverted',
      );
      expect(await store.find(market, 'list-paging')).toMatchObject({
        value: 'prev-next',
        version: 1,
      });
    });

    it('answers gone for a value before that is not a value of the setting', async () => {
      for (const before of [{ value: 25 }, { value: null }, {}]) {
        expect(await revert({ before, after: { value: 'pages' } })).toBe('gone');
      }
      expect(store.written).toHaveLength(0);
    });

    it('refuses to revert as anyone but a signed-in admin acting as themselves', async () => {
      const request = { before: { value: 'pages' }, after: { value: 'prev-next' } };
      await change({ code: 'list-paging', value: 'prev-next', expectedVersion: 0 });
      for (const context of [sellerCtx(), anonymous, actingAs(adminCtx())]) {
        await expect(revert(request, context)).rejects.toThrow();
      }
      expect(store.written).toHaveLength(1);
    });

    it('answers changed-since once the setting moved on, and gone for a value no longer defined', async () => {
      await change({ code: 'list-paging', value: 'prev-next', expectedVersion: 0 });
      await change({ code: 'list-paging', value: 'pages', expectedVersion: 1 });
      expect(await revert({ before: { value: 'pages' }, after: { value: 'prev-next' } })).toBe(
        'changed-since',
      );
      expect(await revert({ before: { value: 'endless' }, after: { value: 'pages' } })).toBe(
        'gone',
      );
      expect(store.written).toHaveLength(2);
      const unknown = await new SettingsReverter(deps).revert(adminCtx(), {
        requestId: id<'SystemRequest'>(0x5e2),
        subjectRef: 'retired-setting',
        before: { value: 'a' },
        after: { value: 'b' },
      });
      expect(unknown).toBe('gone');
    });

    it('labels each setting by its name for the queue, and no unknown code', async () => {
      const labels = await new SettingsReverter(deps).describe(adminCtx(), [
        'list-paging',
        'cart-mode',
        'retired-setting',
      ]);
      expect([...labels]).toEqual([
        ['list-paging', 'List paging'],
        ['cart-mode', 'Cart mode'],
      ]);
    });
  });

  describe('monthly revenue target', () => {
    const currency = markets.get(market.marketId).defaultCurrency;
    const otherCurrency = currency === 'AUD' ? 'NZD' : 'AUD';
    const changeTarget = (input: Record<string, unknown>, context = adminCtx()) =>
      new ChangeMonthlyRevenueTargetSetting(gate, deps, {
        currencyOf: (m) => markets.get(m.marketId).defaultCurrency,
      }).execute(context, input);
    const facade = () =>
      new SettingsFacadeImplementation(
        new ReadAiDescriptionWriter(gate, deps),
        new ReadCartMode(gate, deps),
        new ReadMonthlyRevenueTarget(gate, deps),
      );

    it('has no target before any change, then sets it in the Market currency with history and an amount audit row', async () => {
      const view = await new ViewMonthlyRevenueTargetSetting(gate, deps).execute(adminCtx(), {});
      expect(view.ok && view.value[0]).toMatchObject({
        code: 'monthly-revenue-target',
        value: 'none',
        version: 0,
      });
      expect(await facade().monthlyRevenueTarget(adminCtx())).toEqual({ ok: true, value: null });
      const set = await changeTarget({
        target: { amount: '24000000', currency },
        expectedVersion: 0,
      });
      expect(set.ok && set.value).toMatchObject({ value: `${currency}:24000000`, version: 1 });
      expect(audit.entries).toEqual([
        expect.objectContaining({
          action: 'settings.monthly-revenue-target.changed',
          before: { target: null },
          after: { target: { amount: 24000000n, currency }, version: 1 },
        }),
      ]);
      expect(await facade().monthlyRevenueTarget(adminCtx())).toEqual({
        ok: true,
        value: { amount: 24000000n, currency },
      });
      const cleared = await changeTarget({ target: null, expectedVersion: 1 });
      expect(cleared.ok && cleared.value).toMatchObject({ value: 'none', version: 2 });
      expect(store.written.map((row) => row.value)).toEqual([`${currency}:24000000`, 'none']);
      const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
      expect(await store.find(other, 'monthly-revenue-target')).toBeNull();
    });

    it.each([
      [{ amount: '0', currency: 'CUR' }, ['target.amount']],
      [{ amount: '-5', currency: 'CUR' }, ['target.amount']],
      [{ amount: 100, currency: 'CUR' }, ['target.amount']],
      [{ amount: '1234567890123456', currency: 'CUR' }, ['target.amount']],
      [{ amount: '100', currency: 'OTHER' }, ['target.currency']],
      [{ amount: '100', currency: 'CUR', extra: 1 }, ['target']],
      ['100', ['target']],
      [undefined, ['target']],
    ])('refuses the target %j', async (target, paths) => {
      const fill = (value: unknown): unknown =>
        value !== null && typeof value === 'object'
          ? Object.fromEntries(
              Object.entries(value).map(([key, item]) => [
                key,
                item === 'CUR' ? currency : item === 'OTHER' ? otherCurrency : item,
              ]),
            )
          : value;
      const out = await changeTarget({ target: fill(target), expectedVersion: 0 });
      expect(!out.ok && out.error.code).toBe('validation.failed');
      expect(!out.ok && 'fields' in out.error && out.error.fields.map((f) => f.path)).toEqual(
        paths,
      );
      expect(store.written).toHaveLength(0);
    });

    it('refuses acting-as and a stale version, and reverts to the target before', async () => {
      const acting = await changeTarget(
        { target: { amount: '100', currency }, expectedVersion: 0 },
        actingAs(adminCtx()),
      );
      expect(!acting.ok && acting.error.code).toBe('access.denied');
      await changeTarget({ target: { amount: '100', currency }, expectedVersion: 0 });
      const stale = await changeTarget({ target: { amount: '200', currency }, expectedVersion: 0 });
      expect(!stale.ok && stale.error.code).toBe('settings.conflict');
      await changeTarget({ target: { amount: '200', currency }, expectedVersion: 1 });
      const reverted = await new SettingsReverter(deps).revert(adminCtx(), {
        requestId: id<'SystemRequest'>(0x5e3),
        subjectRef: 'monthly-revenue-target',
        before: { value: `${currency}:100` },
        after: { value: `${currency}:200` },
      });
      expect(reverted).toBe('reverted');
      expect(store.rows.get(`${code}/monthly-revenue-target`)?.value).toBe(`${currency}:100`);
      expect(audit.entries.at(-1)).toMatchObject({
        action: 'settings.monthly-revenue-target.changed',
        before: { target: { amount: 200n, currency } },
        after: { target: { amount: 100n, currency }, version: 3 },
      });
    });

    it('answers unavailable, never "no target", when the store cannot be read', async () => {
      store.failReads = true;
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      try {
        expect(await facade().monthlyRevenueTarget(adminCtx())).toEqual({
          ok: false,
          error: { code: 'access.unavailable' },
        });
      } finally {
        warn.mockRestore();
      }
    });
  });

  describe('the Offer review policy (risk-based Offer approval)', () => {
    const saveOfferReview = (input: Record<string, unknown>, context = adminCtx()) =>
      new ChangeOfferReviewSettings(gate, deps).execute(context, input);

    it('shows the launch defaults with version 0 before any change', async () => {
      const view = await new ViewOfferReviewSettings(gate, deps).execute(adminCtx(), {});
      expect(
        view.ok && view.value.map(({ code, value, version }) => [code, value, version]),
      ).toEqual([
        ['offer-review-mode', 'risk-based', 0],
        ['offer-review-probation-offers', '10', 0],
        ['offer-review-reference-sellers', '3', 0],
        ['offer-review-price-band', '50', 0],
        ['offer-review-sampling', '5', 0],
        ['offer-review-certificate-badges', 'review', 0],
        ['offer-review-backlog-count', '50', 0],
        ['offer-review-backlog-hours', '24', 0],
      ]);
    });

    it('saves several settings in one write, each with its history and audit row', async () => {
      const saved = await saveOfferReview({
        changes: [
          { code: 'offer-review-probation-offers', value: '20', expectedVersion: 0 },
          { code: 'offer-review-sampling', value: 10, expectedVersion: 0 },
          { code: 'offer-review-mode', value: 'all', expectedVersion: 0 },
        ],
      });
      expect(
        saved.ok && saved.value.map(({ code, value, version }) => [code, value, version]),
      ).toEqual([
        ['offer-review-probation-offers', '20', 1],
        ['offer-review-sampling', '10', 1],
        ['offer-review-mode', 'all', 1],
      ]);
      expect(store.written.map((row) => [row.code, row.previousValue, row.value])).toEqual([
        ['offer-review-probation-offers', null, '20'],
        ['offer-review-sampling', null, '10'],
        ['offer-review-mode', null, 'all'],
      ]);
      expect(audit.entries).toEqual([
        expect.objectContaining({
          action: 'settings.market-setting.number-changed',
          targetId: 'offer-review-probation-offers',
          before: { value: 10 },
          after: { value: 20, version: 1 },
        }),
        expect.objectContaining({
          action: 'settings.market-setting.number-changed',
          targetId: 'offer-review-sampling',
          before: { value: 5 },
          after: { value: 10, version: 1 },
        }),
        expect.objectContaining({
          action: 'settings.market-setting.changed',
          targetId: 'offer-review-mode',
          before: { value: 'risk-based' },
          after: { value: 'all', version: 1 },
        }),
      ]);
    });

    it('saves nothing when any one version is stale', async () => {
      await saveOfferReview({
        changes: [{ code: 'offer-review-price-band', value: '40', expectedVersion: 0 }],
      });
      const stale = await saveOfferReview({
        changes: [
          { code: 'offer-review-sampling', value: '7', expectedVersion: 0 },
          { code: 'offer-review-price-band', value: '30', expectedVersion: 0 },
        ],
      });
      expect(!stale.ok && stale.error.code).toBe('settings.conflict');
      expect(store.written).toHaveLength(1);
      expect(await store.find(market, 'offer-review-sampling')).toBeNull();
    });

    it.each([
      ['a number below its bounds', { code: 'offer-review-reference-sellers', value: '1' }],
      ['a number above its bounds', { code: 'offer-review-sampling', value: '101' }],
      ['a number with a leading zero', { code: 'offer-review-price-band', value: '050' }],
      ['a fraction', { code: 'offer-review-probation-offers', value: '1.5' }],
      ['an exponent', { code: 'offer-review-probation-offers', value: '1e1' }],
      ['a negative number', { code: 'offer-review-probation-offers', value: -1 }],
      ['a choice outside the list', { code: 'offer-review-mode', value: 'some' }],
      ['a setting of another page', { code: 'list-paging', value: 'prev-next' }],
      ['an unknown setting', { code: 'offer-review-anything', value: '1' }],
    ])('refuses %s and saves nothing', async (_name, change) => {
      const refused = await saveOfferReview({
        changes: [
          { code: 'offer-review-sampling', value: '6', expectedVersion: 0 },
          { ...change, expectedVersion: 0 },
        ],
      });
      expect(!refused.ok && refused.error.code).toBe('validation.failed');
      expect(store.written).toHaveLength(0);
    });

    it('accepts each bound itself, as a number or as decimal text', async () => {
      const saved = await saveOfferReview({
        changes: [
          { code: 'offer-review-probation-offers', value: 0, expectedVersion: 0 },
          { code: 'offer-review-reference-sellers', value: '20', expectedVersion: 0 },
          { code: 'offer-review-price-band', value: '200', expectedVersion: 0 },
          { code: 'offer-review-sampling', value: '100', expectedVersion: 0 },
        ],
      });
      expect(saved.ok && saved.value.map((row) => row.value)).toEqual(['0', '20', '200', '100']);
      const lower = await saveOfferReview({
        changes: [
          { code: 'offer-review-reference-sellers', value: '2', expectedVersion: 1 },
          { code: 'offer-review-price-band', value: 5, expectedVersion: 1 },
          { code: 'offer-review-probation-offers', value: '100', expectedVersion: 1 },
        ],
      });
      expect(lower.ok && lower.value.map((row) => row.value)).toEqual(['2', '5', '100']);
    });

    it('saves the queue backlog limits and hands them to the system actor through the facade', async () => {
      const facade = new SettingsFacadeImplementation(
        new ReadAiDescriptionWriter(gate, deps),
        new ReadCartMode(gate, deps),
        new ReadMonthlyRevenueTarget(gate, deps),
        undefined,
        new ReadOfferQueueBacklogLimits(gate, deps),
      );
      const system = testCallContext(market, 'system', 'settings-sys-abcd');
      expect(await facade.offerQueueBacklogLimits(system)).toEqual({ count: 50, hours: 24 });
      const saved = await saveOfferReview({
        changes: [
          { code: 'offer-review-backlog-count', value: '120', expectedVersion: 0 },
          { code: 'offer-review-backlog-hours', value: 48, expectedVersion: 0 },
        ],
      });
      expect(saved.ok).toBe(true);
      expect(await facade.offerQueueBacklogLimits(system)).toEqual({ count: 120, hours: 48 });
      for (const bad of [
        { code: 'offer-review-backlog-count', value: '0', expectedVersion: 1 },
        { code: 'offer-review-backlog-hours', value: '721', expectedVersion: 1 },
      ]) {
        expect((await saveOfferReview({ changes: [bad] })).ok).toBe(false);
      }
      // An admin is not the system actor: the use case refuses it and the facade answers nothing.
      expect(await facade.offerQueueBacklogLimits(adminCtx())).toBeNull();
      // An unreadable store answers nothing (the alert acts on no guess), not the safe values.
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      try {
        store.failReads = true;
        expect(await facade.offerQueueBacklogLimits(system)).toBeNull();
        store.failReads = false;
      } finally {
        warn.mockRestore();
      }
    });

    it('answers each safe value when the store cannot be read or holds a value out of bounds', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      const SAFE = {
        'offer-review-mode': 'all',
        'offer-review-probation-offers': '100',
        'offer-review-reference-sellers': '20',
        'offer-review-price-band': '5',
        'offer-review-sampling': '100',
        'offer-review-certificate-badges': 'review',
        'offer-review-backlog-count': '50',
        'offer-review-backlog-hours': '24',
      };
      try {
        store.failReads = true;
        for (const [setting, safe] of Object.entries(SAFE)) {
          expect(await readSettingValue(deps, adminCtx(), setting)).toBe(safe);
        }
        store.failReads = false;
        // A row changed by hand to a value the definition does not allow is never passed on.
        store.rows.set(`${market.marketId}/offer-review-price-band`, {
          code: 'offer-review-price-band',
          value: '0',
          version: 1,
          updatedAt: T0,
          updatedBy: ADMIN,
        });
        expect(await readSettingValue(deps, adminCtx(), 'offer-review-price-band')).toBe('5');
        expect(await readSettingValue(deps, adminCtx(), 'offer-review-sampling')).toBe('5');
        expect(warn).toHaveBeenCalledWith(
          expect.objectContaining({
            code: 'offer-review-price-band',
            reason: 'stored-value-invalid',
          }),
        );
      } finally {
        warn.mockRestore();
      }
    });

    it('refuses the whole page without a note where the area is reviewed, and saves nothing', async () => {
      review.review('marketplace');
      const refused = await saveOfferReview({
        changes: [
          { code: 'offer-review-sampling', value: '6', expectedVersion: 0 },
          { code: 'offer-review-mode', value: 'all', expectedVersion: 0 },
        ],
      });
      expect(!refused.ok && refused.error.code).toBe('validation.failed');
      expect(review.opened).toHaveLength(0);
      expect(!refused.ok && refused.error).toMatchObject({ fields: [{ path: 'note' }] });
      expect(store.written).toHaveLength(0);
    });

    it('refuses an empty list, a setting named twice, and a list that is not one', async () => {
      const twice = { code: 'offer-review-sampling', value: '6', expectedVersion: 0 };
      for (const changes of [[], [twice, twice], 'offer-review-sampling', undefined]) {
        const refused = await saveOfferReview({ changes });
        expect(!refused.ok && refused.error.code).toBe('validation.failed');
      }
      expect(store.written).toHaveLength(0);
    });

    it('refuses anyone but an admin acting as themselves', async () => {
      const changes = [{ code: 'offer-review-sampling', value: '6', expectedVersion: 0 }];
      for (const context of [sellerCtx(), actingAs(adminCtx())]) {
        const refused = await saveOfferReview({ changes }, context);
        expect(!refused.ok && refused.error.code).toBe('access.denied');
      }
      expect(store.written).toHaveLength(0);
    });

    it('opens one review request per changed setting, and a revert restores a number', async () => {
      review.review('marketplace');
      await saveOfferReview({
        changes: [
          { code: 'offer-review-probation-offers', value: '0', expectedVersion: 0 },
          { code: 'offer-review-certificate-badges', value: 'automatic', expectedVersion: 0 },
        ],
        note: 'Launch sellers are known to the team',
      });
      expect(review.opened.map((opened) => [opened.subjectRef, opened.risk])).toEqual([
        ['offer-review-probation-offers', 'high'],
        ['offer-review-certificate-badges', 'high'],
      ]);
      const outcome = await new SettingsReverter(deps).revert(adminCtx(), {
        requestId: id<'SystemRequest'>(0x5e4),
        subjectRef: 'offer-review-probation-offers',
        before: { value: '10' },
        after: { value: '0' },
      });
      expect(outcome).toBe('reverted');
      expect(await store.find(market, 'offer-review-probation-offers')).toMatchObject({
        value: '10',
        version: 2,
      });
      expect(audit.entries.at(-1)).toMatchObject({
        action: 'settings.market-setting.number-changed',
        before: { value: 0 },
        after: { value: 10, version: 2 },
      });
    });
  });
  describe('the Offer review emergency stop (R0)', () => {
    const names = {
      namesOf: (_c: CallContext, ids: readonly string[]) =>
        Promise.resolve(new Map(ids.map((accountId) => [accountId, 'Leila Admin']))),
    };
    const view = (context = adminCtx()) =>
      new ViewOfferReviewEmergencyStop(gate, { settings: deps, names }).execute(context, {});
    const stop = (input: Record<string, unknown>, context = adminCtx()) =>
      new ChangeOfferReviewEmergencyStop(gate, deps).execute(context, input);

    it('is off by default, with no switch time and no name', async () => {
      expect(await view()).toEqual({
        ok: true,
        value: { on: false, version: 0, changedAt: null, changedBy: null },
      });
    });

    it('always needs a reason, even where settings changes are not reviewed', async () => {
      for (const note of [undefined, '', '   ']) {
        expect(await stop({ value: 'on', expectedVersion: 0, note })).toEqual({
          ok: false,
          error: { code: 'validation.failed', fields: [{ path: 'note', code: 'required' }] },
        });
      }
      expect(await stop({ value: 'on', expectedVersion: 0, note: 'x'.repeat(501) })).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'note', code: 'too-long' }] },
      });
      expect(store.written).toHaveLength(0);
    });

    it('switches on at once, audited; the banner names who and when, and the policy reads it', async () => {
      const saved = await stop({ value: 'on', expectedVersion: 0, note: 'Fraud wave' });
      expect(saved.ok && saved.value.map(({ code, value }) => [code, value])).toEqual([
        ['offer-review-emergency-stop', 'on'],
      ]);
      expect(audit.entries.at(-1)).toMatchObject({
        action: 'settings.market-setting.changed',
        targetId: 'offer-review-emergency-stop',
        before: { value: 'off' },
        after: { value: 'on', version: 1 },
      });
      const shown = await view();
      expect(shown.ok && shown.value).toMatchObject({
        on: true,
        version: 1,
        changedBy: 'Leila Admin',
      });
      const policy = await new ReadPolicyForStop(gate, deps).execute(anonymous, {});
      expect(policy.ok && policy.value.emergencyStop).toBe(true);
    });

    it('takes no other code and no other value', async () => {
      expect((await stop({ value: 'maybe', expectedVersion: 0, note: 'x' })).ok).toBe(false);
      const page = await new ChangeOfferReviewSettings(gate, deps).execute(adminCtx(), {
        changes: [{ code: 'offer-review-emergency-stop', value: 'on', expectedVersion: 0 }],
        note: 'x',
      });
      expect(page.ok).toBe(false);
    });

    it('spends a fresh two-step proof of the admin, and saves nothing without one', async () => {
      proofLeft = false;
      expect(await stop({ value: 'on', expectedVersion: 0, note: 'Fraud wave' })).toEqual({
        ok: false,
        error: {
          code: 'second-factor.required',
          actionKey: 'settings.offer-review-emergency-stop.change',
        },
      });
      expect(store.written).toHaveLength(0);
      proofLeft = true;
      expect((await stop({ value: 'on', expectedVersion: 0, note: 'Fraud wave' })).ok).toBe(true);
      expect(spentProofs).toEqual(['settings.offer-review-emergency-stop.change']);
    });

    it('spends a fresh proof for the Offer review page too, and saves nothing without one', async () => {
      const page = () =>
        new ChangeOfferReviewSettings(gate, deps).execute(adminCtx(), {
          changes: [{ code: 'offer-review-sampling', value: '10', expectedVersion: 0 }],
          note: 'x',
        });
      proofLeft = false;
      expect(await page()).toEqual({
        ok: false,
        error: { code: 'second-factor.required', actionKey: 'settings.offer-review.change' },
      });
      expect(store.written).toHaveLength(0);
      proofLeft = true;
      expect((await page()).ok).toBe(true);
      expect(spentProofs).toEqual(['settings.offer-review.change']);
    });

    it('spends no proof on a stale version', async () => {
      expect((await stop({ value: 'on', expectedVersion: 3, note: 'x' })).ok).toBe(false);
      expect(spentProofs).toEqual([]);
    });

    it('is never switched off by a rejected review; a rejected "off" is restored on', async () => {
      const reverter = new SettingsReverter(deps);
      await stop({ value: 'on', expectedVersion: 0, note: 'Fraud wave' });
      expect(
        await reverter.revert(adminCtx(), {
          requestId: id<'SystemRequest'>(0x5e2),
          subjectRef: 'offer-review-emergency-stop',
          before: { value: 'off' },
          after: { value: 'on' },
        }),
      ).toBe('not-permitted');
      await stop({ value: 'off', expectedVersion: 1, note: 'Over' });
      expect(
        await reverter.revert(adminCtx(), {
          requestId: id<'SystemRequest'>(0x5e2),
          subjectRef: 'offer-review-emergency-stop',
          before: { value: 'on' },
          after: { value: 'off' },
        }),
      ).toBe('reverted');
    });

    it('shows the banner to admins only', async () => {
      expect(await view(sellerCtx())).toEqual({ ok: false, error: { code: 'access.denied' } });
      expect((await view(anonymous)).ok).toBe(false);
    });
  });

  describe('the AI Gateway settings (G4, docs/design/domain/platform-ai.md section 8)', () => {
    const limits = (input: Record<string, unknown>, context = adminCtx()) =>
      new ChangeAiGatewayLimits(gate, deps).execute(context, input);
    const aiStop = (input: Record<string, unknown>, context = adminCtx()) =>
      new ChangeAiGatewayEmergencyStop(gate, deps).execute(context, input);
    const controls = () => new SettingsAiGatewayControls(deps).read(adminCtx());
    const cap = (codeOf: string, value: unknown, expectedVersion = 0) => ({
      code: codeOf,
      value,
      expectedVersion,
    });
    /** No row: no cap but the buyer chat's own, whose defaults are the assistant's former ones (G4d2). */
    const DEFAULT_CAPS = {
      ...NO_CAPS,
      capabilities: { 'assistant.buyer-chat': { day: 10_000_000, month: 200_000_000 } },
    };
    /** No row: every capability switch on (G4d3). */
    // Every task type's in-house stage off with no model, the rollback limits at their defaults
    // (G6b settings, read by the gateway from G6c).
    const OFF_PAGE = { stage: 'off', family: null, shadowPercent: 0, rolloutPercent: 0 };
    const IN_HOUSE_DEFAULTS = {
      tasks: { chat: OFF_PAGE, extract: OFF_PAGE, write: OFF_PAGE, vision: OFF_PAGE },
      rollback: { errorsPermille: 20, guardPermille: 10, minSample: 200 },
      // No in-house stage, model or rollout row: no task changed (G6d3).
      changedAt: {},
    };
    const ALL_ON = {
      'assistant.buyer-chat': true,
      'catalog.description-writer.seller': true,
      'catalog.description-writer.admin': true,
      'assistant.seller-chat': true,
      'assistant.seller-extract': true,
      'assistant.seller-read-file': true,
      'catalog.label-read': true,
      'assistant.buyer-read-list': true,
    };

    it('shows the stop off and every cap none by default (the evaluation budget 0, G4c; the buyer chat its own defaults, G4d2); the gateway reads no other cap and no stop', async () => {
      const view = await new ViewAiGatewaySettings(gate, deps).execute(adminCtx(), {});
      expect(
        view.ok && view.value.map(({ code, value, version }) => [code, value, version]),
      ).toEqual([
        ['ai-gateway-emergency-stop', 'off', 0],
        ['ai-cap-market-day', 'none', 0],
        ['ai-cap-market-month', 'none', 0],
        ['ai-cap-capability-day', 'none', 0],
        ['ai-cap-seller-day', 'none', 0],
        ['ai-cap-guest-day', 'none', 0],
        ['ai-cap-evaluation-month', '0', 0],
        ['ai-cap-buyer-chat-day', '10000000', 0],
        ['ai-cap-buyer-chat-month', '200000000', 0],
        ['ai-capability-assistant-buyer-chat', 'on', 0],
        ['ai-capability-catalog-description-writer-seller', 'on', 0],
        ['ai-capability-catalog-description-writer-admin', 'on', 0],
        ['ai-capability-assistant-seller-chat', 'on', 0],
        ['ai-capability-assistant-seller-extract', 'on', 0],
        ['ai-capability-assistant-seller-read-file', 'on', 0],
        ['ai-capability-catalog-label-read', 'on', 0],
        ['ai-capability-assistant-buyer-read-list', 'on', 0],
      ]);
      expect(await controls()).toEqual({
        stopped: false,
        caps: DEFAULT_CAPS,
        models: NO_MODEL_LISTS,
        capabilities: ALL_ON,
        inHouse: IN_HOUSE_DEFAULTS,
      });
    });

    it('lowers a cap without a two-step code, audited in micro-dollars; the gateway reads it', async () => {
      proofLeft = false;
      const saved = await limits({ changes: [cap('ai-cap-market-day', '5000000')] });
      expect(saved.ok && saved.value.map(({ value, version }) => [value, version])).toEqual([
        ['5000000', 1],
      ]);
      expect(spentProofs).toEqual([]);
      expect(audit.entries.at(-1)).toMatchObject({
        action: 'settings.ai-cap.changed',
        targetId: 'ai-cap-market-day',
        before: { microUsd: null },
        after: { microUsd: 5_000_000, version: 1 },
      });
      expect((await controls()).caps).toEqual({ ...DEFAULT_CAPS, marketDay: 5_000_000 });
      // Lower again, and to 0 (nothing allowed): still no code.
      expect((await limits({ changes: [cap('ai-cap-market-day', '0', 1)] })).ok).toBe(true);
      expect((await controls()).caps.marketDay).toBe(0);
    });

    it('needs a fresh two-step code to raise or lift a cap, and saves nothing without one', async () => {
      await limits({ changes: [cap('ai-cap-guest-day', '100')] });
      for (const value of ['101', 'none']) {
        proofLeft = false;
        expect(await limits({ changes: [cap('ai-cap-guest-day', value, 1)] })).toEqual({
          ok: false,
          error: { code: 'second-factor.required', actionKey: 'settings.ai-gateway-limits.raise' },
        });
        expect(store.written).toHaveLength(1);
      }
      // One raise among several lowered caps still needs the code.
      proofLeft = false;
      const mixed = await limits({
        changes: [cap('ai-cap-market-day', '10'), cap('ai-cap-guest-day', '200', 1)],
      });
      expect(mixed.ok).toBe(false);
      proofLeft = true;
      expect((await limits({ changes: [cap('ai-cap-guest-day', '200', 1)] })).ok).toBe(true);
      expect(spentProofs).toEqual(['settings.ai-gateway-limits.raise']);
    });

    it('takes only none or whole micro-dollars up to 10^12, and only cap codes', async () => {
      for (const value of ['-1', '1.5', '07', '1e3', '1000000000001', 5, '', 'off']) {
        const refused = await limits({ changes: [cap('ai-cap-seller-day', value)] });
        expect(refused).toEqual({
          ok: false,
          error: {
            code: 'validation.failed',
            fields: [{ path: 'changes.0.value', code: 'value' }],
          },
        });
      }
      expect((await limits({ changes: [cap('ai-cap-seller-day', '1000000000000')] })).ok).toBe(
        true,
      );
      expect((await limits({ changes: [cap('ai-gateway-emergency-stop', 'on')] })).ok).toBe(false);
      expect((await limits({ changes: [cap('list-paging', 'pages')] })).ok).toBe(false);
    });

    it('switches the stop on with a reason and no code; switching it off needs the code', async () => {
      proofLeft = false;
      expect(await aiStop({ value: 'on', expectedVersion: 0 })).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'note', code: 'required' }] },
      });
      expect((await aiStop({ value: 'on', expectedVersion: 0, note: 'Leak suspected' })).ok).toBe(
        true,
      );
      expect((await controls()).stopped).toBe(true);
      // The reason is kept on the history row although the area is not reviewed (Hassan, PR 1362).
      expect(store.written.at(-1)).toMatchObject({ value: 'on', note: 'Leak suspected' });
      expect(audit.entries.at(-1)).toMatchObject({
        action: 'settings.market-setting.changed',
        targetId: 'ai-gateway-emergency-stop',
        before: { value: 'off' },
        after: { value: 'on', version: 1 },
      });
      expect(await aiStop({ value: 'off', expectedVersion: 1, note: 'Fixed' })).toEqual({
        ok: false,
        error: {
          code: 'second-factor.required',
          actionKey: 'settings.ai-gateway-emergency-stop.resume',
        },
      });
      expect((await controls()).stopped).toBe(true);
      proofLeft = true;
      expect((await aiStop({ value: 'off', expectedVersion: 1, note: 'Fixed' })).ok).toBe(true);
      expect((await controls()).stopped).toBe(false);
      expect(spentProofs).toEqual(['settings.ai-gateway-emergency-stop.resume']);
    });

    it('is reviewed at high risk where the area is reviewed', async () => {
      review.review('marketplace');
      await aiStop({ value: 'on', expectedVersion: 0, note: 'Leak suspected' });
      await limits({ changes: [cap('ai-cap-market-month', '10')], note: 'Tighter' });
      expect(review.opened.map((opened) => [opened.subjectRef, opened.risk])).toEqual([
        ['ai-gateway-emergency-stop', 'high'],
        ['ai-cap-market-month', 'high'],
      ]);
    });

    it('never allows more AI by a revert: a lowered cap or a stop is not undone, a raise is', async () => {
      const reverter = new SettingsReverter(deps);
      const revert = (subjectRef: string, before: string, after: string) =>
        reverter.revert(adminCtx(), {
          requestId: id<'SystemRequest'>(0x5e3),
          subjectRef,
          before: { value: before },
          after: { value: after },
        });
      await limits({ changes: [cap('ai-cap-market-day', '100')] });
      expect(await revert('ai-cap-market-day', 'none', '100')).toBe('not-permitted');
      await aiStop({ value: 'on', expectedVersion: 0, note: 'Leak suspected' });
      expect(await revert('ai-gateway-emergency-stop', 'off', 'on')).toBe('not-permitted');
      proofLeft = true;
      await limits({ changes: [cap('ai-cap-market-day', '500', 1)] });
      expect(await revert('ai-cap-market-day', '100', '500')).toBe('reverted');
      expect((await controls()).caps.marketDay).toBe(100);
    });

    it('audits a change away from an invalid stored cap as from 0, the value in force (Hassan, PR 1362)', async () => {
      store.rows.set(`${market.marketId}/ai-cap-seller-day`, {
        code: 'ai-cap-seller-day',
        value: 'lots',
        version: 1,
        updatedAt: T0,
        updatedBy: ADMIN,
      });
      proofLeft = false;
      expect((await limits({ changes: [cap('ai-cap-seller-day', '10', 1)] })).ok).toBe(false);
      proofLeft = true;
      expect((await limits({ changes: [cap('ai-cap-seller-day', '10', 1)] })).ok).toBe(true);
      expect(audit.entries.at(-1)).toMatchObject({
        before: { microUsd: 0 },
        after: { microUsd: 10, version: 2 },
      });
    });

    it('passes the stored in-house settings to the gateway, a value not allowed at its safe value (G6c)', async () => {
      const row = (code: string, value: string) =>
        store.rows.set(`${market.marketId}/${code}`, {
          code,
          value,
          version: 1,
          updatedAt: T0,
          updatedBy: ADMIN,
        });
      row('ai-in-house-stage-write', 'shadow');
      row('ai-in-house-model-write', 'house-1');
      row('ai-in-house-shadow-write', '25');
      row('ai-in-house-stage-chat', 'everywhere');
      row('ai-in-house-shadow-chat', '250');
      row('ai-in-house-rollback-errors', '5');
      row('ai-in-house-rollback-sample', 'many');
      const { inHouse } = await controls();
      expect(inHouse.tasks.write).toEqual({
        stage: 'shadow',
        family: 'house-1',
        shadowPercent: 25,
        rolloutPercent: 0,
      });
      expect(inHouse.tasks.chat).toEqual({ ...OFF_PAGE, stage: 'off', shadowPercent: 0 });
      expect(inHouse.rollback).toEqual({ errorsPermille: 5, guardPermille: 10, minSample: 100 });
      // A stage, model or rollout row dates the task's last change (G6d3); a shadow row does not.
      expect(inHouse.changedAt).toEqual({ write: T0, chat: T0 });
    });

    it('reads a stored value the definition does not allow as the tightest (cap 0, stop on, switch off)', async () => {
      store.rows.set(`${market.marketId}/ai-cap-capability-day`, {
        code: 'ai-cap-capability-day',
        value: 'lots',
        version: 1,
        updatedAt: T0,
        updatedBy: ADMIN,
      });
      store.rows.set(`${market.marketId}/ai-gateway-emergency-stop`, {
        code: 'ai-gateway-emergency-stop',
        value: 'maybe',
        version: 1,
        updatedAt: T0,
        updatedBy: ADMIN,
      });
      store.rows.set(`${market.marketId}/ai-capability-assistant-buyer-chat`, {
        code: 'ai-capability-assistant-buyer-chat',
        value: 'yes',
        version: 1,
        updatedAt: T0,
        updatedBy: ADMIN,
      });
      expect(await controls()).toEqual({
        stopped: true,
        caps: { ...DEFAULT_CAPS, capabilityDay: 0 },
        models: NO_MODEL_LISTS,
        // An invalid switch is off (G4d3).
        capabilities: { ...ALL_ON, 'assistant.buyer-chat': false },
        inHouse: IN_HOUSE_DEFAULTS,
      });
    });

    describe("the buyer chat's own day and month caps (G4d2)", () => {
      const DAY = 'ai-cap-buyer-chat-day';
      const MONTH = 'ai-cap-buyer-chat-month';
      const chat = async () => (await controls()).caps.capabilities['assistant.buyer-chat'];

      it('lowers either without a two-step code, audited in micro-dollars; the gateway reads them', async () => {
        proofLeft = false;
        const saved = await limits({ changes: [cap(DAY, '5000000'), cap(MONTH, '150000000')] });
        expect(saved.ok).toBe(true);
        expect(spentProofs).toEqual([]);
        expect(audit.entries.slice(-2)).toMatchObject([
          {
            action: 'settings.ai-cap.changed',
            targetId: DAY,
            before: { microUsd: 10_000_000 },
            after: { microUsd: 5_000_000, version: 1 },
          },
          {
            action: 'settings.ai-cap.changed',
            targetId: MONTH,
            before: { microUsd: 200_000_000 },
            after: { microUsd: 150_000_000, version: 1 },
          },
        ]);
        expect(await chat()).toEqual({ day: 5_000_000, month: 150_000_000 });
      });

      it('needs the two-step code to raise or lift either', async () => {
        for (const [code_, value] of [
          [DAY, '10000001'],
          [MONTH, 'none'],
        ] as const) {
          proofLeft = false;
          expect(await limits({ changes: [cap(code_, value)] })).toEqual({
            ok: false,
            error: {
              code: 'second-factor.required',
              actionKey: 'settings.ai-gateway-limits.raise',
            },
          });
        }
        expect(store.written).toHaveLength(0);
        proofLeft = true;
        expect((await limits({ changes: [cap(MONTH, 'none')] })).ok).toBe(true);
        expect(spentProofs).toEqual(['settings.ai-gateway-limits.raise']);
        expect(await chat()).toEqual({ day: 10_000_000, month: null });
      });

      it('refuses a day cap above the month cap, on the page as it would stand, before any proof', async () => {
        proofLeft = true;
        expect(await limits({ changes: [cap(MONTH, '5000000')] })).toEqual({
          ok: false,
          error: {
            code: 'validation.failed',
            fields: [{ path: DAY, code: 'range' }],
          },
        });
        expect(await limits({ changes: [cap(DAY, '200000001')] })).toEqual({
          ok: false,
          error: {
            code: 'validation.failed',
            fields: [{ path: DAY, code: 'range' }],
          },
        });
        expect(spentProofs).toEqual([]);
        expect(store.written).toHaveLength(0);
        // Both together, day not above month (equal), and `none` on either side pass.
        expect((await limits({ changes: [cap(DAY, '5000000'), cap(MONTH, '5000000')] })).ok).toBe(
          true,
        );
        expect((await limits({ changes: [cap(MONTH, 'none', 1)] })).ok).toBe(true);
        expect((await limits({ changes: [cap(DAY, '900000000', 1)] })).ok).toBe(true);
        expect(await chat()).toEqual({ day: 900_000_000, month: null });
      });

      it('lets a revert leave the day cap above the month cap: advisory, never blocking a rejected review (Hassan L3)', async () => {
        proofLeft = true;
        expect((await limits({ changes: [cap(DAY, '4000000'), cap(MONTH, '4000000')] })).ok).toBe(
          true,
        );
        expect((await limits({ changes: [cap(MONTH, '10000000', 1)] })).ok).toBe(true);
        expect((await limits({ changes: [cap(DAY, '8000000', 1)] })).ok).toBe(true);
        // The reviewer rejects the month raise: the month goes back to 4 000 000 below the day.
        const reverted = await new SettingsReverter(deps).revert(adminCtx(), {
          requestId: id<'SystemRequest'>(0x5e4),
          subjectRef: MONTH,
          before: { value: '4000000' },
          after: { value: '10000000' },
        });
        expect(reverted).toBe('reverted');
        // Both caps reach the gateway, each enforced on its own line (ai-usage.spec).
        expect(await chat()).toEqual({ day: 8_000_000, month: 4_000_000 });
      });

      it('reads an invalid stored value as 0 (nothing allowed)', async () => {
        store.rows.set(`${market.marketId}/${MONTH}`, {
          code: MONTH,
          value: 'lots',
          version: 1,
          updatedAt: T0,
          updatedBy: ADMIN,
        });
        expect(await chat()).toEqual({ day: 10_000_000, month: 0 });
      });
    });

    it('throws when the store cannot be read (the gateway answers off)', async () => {
      store.failReads = true;
      await expect(controls()).rejects.toThrow();
    });

    it('never answers another Market: a cap set elsewhere is not read here', async () => {
      const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
      store.rows.set(`${other.marketId}/ai-cap-market-day`, {
        code: 'ai-cap-market-day',
        value: '1',
        version: 1,
        updatedAt: T0,
        updatedBy: ADMIN,
      });
      expect((await controls()).caps.marketDay).toBeNull();
    });

    it('is refused in an acting-as session', async () => {
      expect(
        await limits({ changes: [cap('ai-cap-market-day', '1')] }, actingAs(adminCtx())),
      ).toEqual({ ok: false, error: { code: 'access.denied' } });
      expect(
        await aiStop({ value: 'on', expectedVersion: 0, note: 'x' }, actingAs(adminCtx())),
      ).toEqual({ ok: false, error: { code: 'access.denied' } });
    });
  });

  describe('the AI model lists (G4b, docs/design/domain/platform-ai.md sections 7 and 8)', () => {
    /**
     * The External models tab's server checks, faked: `fam-a`, `fam-b` and `fam-cheap` may be
     * chosen, anything else is not evaluated, a family twice is a duplicate, and a saver model must
     * be `fam-cheap` (the only one cheaper than the others).
     */
    class FakeChoices implements Pick<AiModelChoices, 'check' | 'options'> {
      readonly checked: unknown[][] = [];
      check(marketId: string, task: string, list: readonly string[], saver: string | null) {
        this.checked.push([marketId, task, [...list], saver]);
        const seen = new Set<string>();
        const problemOf = (family: string): ModelChoiceProblem | null =>
          ['fam-a', 'fam-b', 'fam-cheap'].includes(family) ? null : 'not-evaluated';
        return {
          list: list.map((family) => {
            if (seen.has(family)) return 'duplicate' as const;
            seen.add(family);
            return problemOf(family);
          }),
          saver:
            saver === null
              ? null
              : list.length === 0
                ? ('saver-without-list' as const)
                : (problemOf(saver) ?? (saver === 'fam-cheap' ? null : 'saver-not-cheaper')),
        };
      }
      options() {
        return {
          chat: [{ family: 'fam-a', problem: null }],
          extract: [],
          write: [{ family: 'fam-x', problem: 'not-evaluated' as const }],
          vision: [{ family: 'fam-a', problem: 'task-unsupported' as const }],
        };
      }
    }
    let choices: FakeChoices;
    beforeEach(() => {
      choices = new FakeChoices();
    });
    const change = (input: Record<string, unknown>, context = adminCtx()) =>
      new ChangeAiModels(gate, deps, choices).execute(context, input);
    const controls = () => new SettingsAiGatewayControls(deps).read(adminCtx());
    const set = (code: string, value: unknown, expectedVersion = 0) => ({
      code,
      value,
      expectedVersion,
    });

    it('shows no list, no saver model and 80 % by default, with what each task type may take', async () => {
      const view = await new ViewAiModels(gate, deps, choices).execute(adminCtx(), {});
      expect(
        view.ok && view.value.settings.map(({ code, value, version }) => [code, value, version]),
      ).toEqual([
        ['ai-models-chat', 'none', 0],
        ['ai-models-extract', 'none', 0],
        ['ai-models-write', 'none', 0],
        ['ai-models-vision', 'none', 0],
        ['ai-saver-chat', 'none', 0],
        ['ai-saver-extract', 'none', 0],
        ['ai-saver-write', 'none', 0],
        ['ai-saver-vision', 'none', 0],
        ['ai-saver-percent', '80', 0],
      ]);
      expect(view.ok && view.value.options.write).toEqual([
        { family: 'fam-x', problem: 'not-evaluated' },
      ]);
      expect((await controls()).models).toEqual(NO_MODEL_LISTS);
    });

    it('needs a fresh two-step code for every change, and saves nothing without one', async () => {
      proofLeft = false;
      expect(await change({ changes: [set('ai-models-chat', 'none')] })).toEqual({
        ok: true,
        value: [expect.objectContaining({ code: 'ai-models-chat', value: 'none', version: 0 })],
      });
      for (const changes of [
        [set('ai-models-chat', 'fam-a')],
        [set('ai-saver-percent', '60')],
        [set('ai-saver-percent', '95')],
      ]) {
        proofLeft = false;
        expect(await change({ changes })).toEqual({
          ok: false,
          error: { code: 'second-factor.required', actionKey: 'settings.ai-models.change' },
        });
      }
      expect(store.written).toHaveLength(0);
    });

    it('writes nothing for a save of the values in force, and asks the code when any value changes', async () => {
      proofLeft = false;
      expect((await change({ changes: [set('ai-saver-percent', '80')] })).ok).toBe(true);
      expect(store.written).toHaveLength(0);
      expect(audit.entries.filter((entry) => entry.action.startsWith('settings.ai-'))).toEqual([]);
      expect(review.opened).toEqual([]);
      // A save of the values in force with one real change spends the code.
      expect(
        await change({ changes: [set('ai-saver-percent', '80'), set('ai-models-chat', 'fam-a')] }),
      ).toEqual({
        ok: false,
        error: { code: 'second-factor.required', actionKey: 'settings.ai-models.change' },
      });
      expect(store.written).toHaveLength(0);
    });

    it('saves a list, a saver model and the threshold; audited by count; the gateway reads them', async () => {
      proofLeft = true;
      const saved = await change({
        changes: [
          set('ai-models-write', 'fam-a,fam-b'),
          set('ai-saver-write', 'fam-cheap'),
          set('ai-saver-percent', '90'),
        ],
      });
      expect(saved.ok && saved.value.map(({ code, value }) => [code, value])).toEqual([
        ['ai-models-write', 'fam-a,fam-b'],
        ['ai-saver-write', 'fam-cheap'],
        ['ai-saver-percent', '90'],
      ]);
      expect(spentProofs).toEqual(['settings.ai-models.change']);
      expect(choices.checked).toEqual([
        [market.marketId, 'write', ['fam-a', 'fam-b'], 'fam-cheap'],
      ]);
      expect(audit.entries.slice(-3)).toMatchObject([
        {
          action: 'settings.ai-models.changed',
          targetId: 'ai-models-write',
          before: { models: 0 },
          after: { models: 2, version: 1 },
        },
        {
          action: 'settings.ai-models.changed',
          targetId: 'ai-saver-write',
          before: { models: 0 },
          after: { models: 1, version: 1 },
        },
        {
          action: 'settings.market-setting.number-changed',
          targetId: 'ai-saver-percent',
          before: { value: 80 },
          after: { value: 90, version: 1 },
        },
      ]);
      expect((await controls()).models).toEqual({
        lists: { write: ['fam-a', 'fam-b'] },
        savers: { write: 'fam-cheap' },
        saverAtPercent: 90,
      });
    });

    it('refuses a list or a saver model the server checks do not allow, before any code is spent', async () => {
      proofLeft = true;
      expect(await change({ changes: [set('ai-models-chat', 'fam-a,fam-z,fam-a')] })).toEqual({
        ok: false,
        error: {
          code: 'validation.failed',
          fields: [
            { path: 'ai-models-chat.1', code: 'not-evaluated' },
            { path: 'ai-models-chat.2', code: 'duplicate' },
          ],
        },
      });
      expect(await change({ changes: [set('ai-saver-chat', 'fam-cheap')] })).toEqual({
        ok: false,
        error: {
          code: 'validation.failed',
          fields: [{ path: 'ai-saver-chat', code: 'saver-without-list' }],
        },
      });
      expect(
        await change({ changes: [set('ai-models-chat', 'fam-a'), set('ai-saver-chat', 'fam-b')] }),
      ).toEqual({
        ok: false,
        error: {
          code: 'validation.failed',
          fields: [{ path: 'ai-saver-chat', code: 'saver-not-cheaper' }],
        },
      });
      expect(spentProofs).toEqual([]);
      expect(store.written).toHaveLength(0);
    });

    it('checks a saver model alone against the list in force, and only the task types changed', async () => {
      proofLeft = true;
      expect((await change({ changes: [set('ai-models-extract', 'fam-a')] })).ok).toBe(true);
      // A stored list that no longer passes does not block a change of another task type.
      store.rows.set(`${market.marketId}/ai-models-chat`, {
        code: 'ai-models-chat',
        value: 'fam-gone',
        version: 1,
        updatedAt: T0,
        updatedBy: ADMIN,
      });
      choices.checked.length = 0;
      proofLeft = true;
      expect((await change({ changes: [set('ai-saver-extract', 'fam-cheap')] })).ok).toBe(true);
      expect(choices.checked).toEqual([[market.marketId, 'extract', ['fam-a'], 'fam-cheap']]);
      // Its saver model is still checked against it.
      proofLeft = true;
      expect(await change({ changes: [set('ai-saver-chat', 'fam-b')] })).toEqual({
        ok: false,
        error: {
          code: 'validation.failed',
          fields: [{ path: 'ai-saver-chat', code: 'saver-not-cheaper' }],
        },
      });
    });

    it('takes only none or 1 to 3 lowercase families, and a threshold of 50 to 99', async () => {
      proofLeft = true;
      for (const value of [
        '',
        'fam-a,',
        ',fam-a',
        'Fam-A',
        'fam-a,fam-b,fam-cheap,fam-a',
        'fam a',
        `f${'a'.repeat(20)}`,
        5,
      ]) {
        expect(await change({ changes: [set('ai-models-chat', value)] })).toEqual({
          ok: false,
          error: {
            code: 'validation.failed',
            fields: [{ path: 'changes.0.value', code: 'value' }],
          },
        });
      }
      expect((await change({ changes: [set('ai-saver-chat', 'fam-a,fam-b')] })).ok).toBe(false);
      for (const value of ['49', '100', '80.5']) {
        expect((await change({ changes: [set('ai-saver-percent', value)] })).ok).toBe(false);
      }
      expect((await change({ changes: [set('ai-cap-market-day', '1')] })).ok).toBe(false);
      expect(store.written).toHaveLength(0);
    });

    it('is reviewed at high risk where the area is reviewed, and a rejected change is reverted', async () => {
      review.review('marketplace');
      proofLeft = true;
      expect(
        (await change({ changes: [set('ai-models-write', 'fam-a')], note: 'Try fam-a' })).ok,
      ).toBe(true);
      expect(review.opened.map((opened) => [opened.subjectRef, opened.risk])).toEqual([
        ['ai-models-write', 'high'],
      ]);
      const reverted = await new SettingsReverter(deps).revert(adminCtx(), {
        requestId: id<'SystemRequest'>(0x5e4),
        subjectRef: 'ai-models-write',
        before: { value: 'none' },
        after: { value: 'fam-a' },
      });
      expect(reverted).toBe('reverted');
      expect((await controls()).models.lists).toEqual({});
    });

    it('restores one setting of a rejected pair alone; the router, not the page, then decides (Hassan 1)', async () => {
      review.review('marketplace');
      proofLeft = true;
      expect(
        (
          await change({
            changes: [set('ai-models-write', 'fam-a'), set('ai-saver-write', 'fam-cheap')],
            note: 'Cheaper fallback',
          })
        ).ok,
      ).toBe(true);
      // The reviewer rejects only the list: the saver model stays with no list to go before.
      expect(
        await new SettingsReverter(deps).revert(adminCtx(), {
          requestId: id<'SystemRequest'>(0x5e5),
          subjectRef: 'ai-models-write',
          before: { value: 'none' },
          after: { value: 'fam-a' },
        }),
      ).toBe('reverted');
      expect((await controls()).models).toEqual({
        lists: {},
        savers: { write: 'fam-cheap' },
        saverAtPercent: 80,
      });
    });

    it('reads a stored value the definition does not allow as no list and a 50 % threshold', async () => {
      for (const [code, value] of [
        ['ai-models-write', 'FAM'],
        ['ai-saver-write', 'fam-a,fam-b'],
        ['ai-saver-percent', '12'],
      ] as const) {
        store.rows.set(`${market.marketId}/${code}`, {
          code,
          value,
          version: 1,
          updatedAt: T0,
          updatedBy: ADMIN,
        });
      }
      expect((await controls()).models).toEqual({ lists: {}, savers: {}, saverAtPercent: 50 });
    });

    it('is refused in an acting-as session and for anyone but an admin', async () => {
      proofLeft = true;
      for (const context of [actingAs(adminCtx()), sellerCtx()]) {
        expect(await change({ changes: [set('ai-models-chat', 'fam-a')] }, context)).toEqual({
          ok: false,
          error: { code: 'access.denied' },
        });
      }
    });
  });

  describe('the AI capability switches, history and panel revert (G4d3)', () => {
    const BUYER_CHAT = 'ai-capability-assistant-buyer-chat';
    const WRITER_SELLER = 'ai-capability-catalog-description-writer-seller';
    const switches = (input: Record<string, unknown>, context = adminCtx()) =>
      new ChangeAiCapabilities(gate, deps).execute(context, input);
    const limits = (input: Record<string, unknown>, context = adminCtx()) =>
      new ChangeAiGatewayLimits(gate, deps).execute(context, input);
    const aiStop = (input: Record<string, unknown>, context = adminCtx()) =>
      new ChangeAiGatewayEmergencyStop(gate, deps).execute(context, input);
    const controls = () => new SettingsAiGatewayControls(deps).read(adminCtx());
    const set = (codeOf: string, value: unknown, expectedVersion = 0) => ({
      code: codeOf,
      value,
      expectedVersion,
    });
    const names = {
      namesOf: (_c: CallContext, ids: readonly string[]) =>
        Promise.resolve(new Map(ids.map((accountId) => [accountId, 'Leila Admin']))),
    };
    const gatewayHistory = (input: Record<string, unknown>, context = adminCtx()) =>
      new ViewAiGatewayHistory(gate, { settings: deps, names }).execute(context, input);
    const modelsHistory = (input: Record<string, unknown>, context = adminCtx()) =>
      new ViewAiModelsHistory(gate, { settings: deps, names }).execute(context, input);
    const revertGateway = (input: Record<string, unknown>, context = adminCtx()) =>
      new RevertAiGatewaySetting(gate, deps).execute(context, input);
    /** Only `fam-a` may be chosen now; anything else is no longer usable (a retired family). */
    const choices = {
      check: (_m: string, _t: string, list: readonly string[], saver: string | null) => ({
        list: list.map((family) => (family === 'fam-a' ? null : ('retired' as const))),
        saver: saver === null ? null : ('saver-not-cheaper' as const),
      }),
      checkInHouse: () => ({
        stage: null,
        family: null,
        shadowPercent: null,
        rolloutPercent: null,
      }),
    };
    const revertModels = (input: Record<string, unknown>, context = adminCtx()) =>
      new RevertAiModelsSetting(gate, deps, choices).execute(context, input);
    const reviewRevert = (subjectRef: string, before: string, after: string) =>
      new SettingsReverter(deps).revert(adminCtx(), {
        requestId: id<'SystemRequest'>(0x5e5),
        subjectRef,
        before: { value: before },
        after: { value: after },
      });

    it('switches a capability off without a two-step code, audited; the gateway reads it off', async () => {
      proofLeft = false;
      const saved = await switches({ changes: [set(BUYER_CHAT, 'off')] });
      expect(saved.ok && saved.value.map(({ value, version }) => [value, version])).toEqual([
        ['off', 1],
      ]);
      expect(spentProofs).toEqual([]);
      expect(audit.entries.at(-1)).toMatchObject({
        action: 'settings.market-setting.changed',
        targetId: BUYER_CHAT,
        before: { value: 'on' },
        after: { value: 'off', version: 1 },
      });
      expect((await controls()).capabilities).toEqual({
        'assistant.buyer-chat': false,
        'catalog.description-writer.seller': true,
        'catalog.description-writer.admin': true,
        'assistant.seller-chat': true,
        'assistant.seller-extract': true,
        'assistant.seller-read-file': true,
        'catalog.label-read': true,
        'assistant.buyer-read-list': true,
      });
    });

    it('needs a fresh two-step code to switch a capability on, and saves nothing without one', async () => {
      await switches({ changes: [set(WRITER_SELLER, 'off')] });
      proofLeft = false;
      expect(await switches({ changes: [set(WRITER_SELLER, 'on', 1)] })).toEqual({
        ok: false,
        error: { code: 'second-factor.required', actionKey: 'settings.ai-capability.resume' },
      });
      expect(store.written).toHaveLength(1);
      expect((await controls()).capabilities['catalog.description-writer.seller']).toBe(false);
      proofLeft = true;
      expect((await switches({ changes: [set(WRITER_SELLER, 'on', 1)] })).ok).toBe(true);
      expect(spentProofs).toEqual(['settings.ai-capability.resume']);
      expect((await controls()).capabilities['catalog.description-writer.seller']).toBe(true);
    });

    it('takes only off or on, only switch codes, and refuses a stale version and acting-as', async () => {
      for (const value of ['yes', '', 1, null]) {
        const refused = await switches({ changes: [set(BUYER_CHAT, value)] });
        expect(!refused.ok && refused.error.code).toBe('validation.failed');
      }
      const otherCode = await switches({ changes: [set('ai-gateway-emergency-stop', 'on')] });
      expect(!otherCode.ok && otherCode.error.code).toBe('validation.failed');
      await switches({ changes: [set(BUYER_CHAT, 'off')] });
      expect(await switches({ changes: [set(BUYER_CHAT, 'on', 0)] })).toEqual({
        ok: false,
        error: { code: 'settings.conflict' },
      });
      expect(await switches({ changes: [set(BUYER_CHAT, 'on', 1)] }, actingAs(adminCtx()))).toEqual(
        { ok: false, error: { code: 'access.denied' } },
      );
      expect(spentProofs).toEqual([]);
    });

    it('never switches a capability on by a review revert; restoring off goes ahead', async () => {
      await switches({ changes: [set(BUYER_CHAT, 'off')] });
      expect(await reviewRevert(BUYER_CHAT, 'on', 'off')).toBe('not-permitted');
      expect((await controls()).capabilities['assistant.buyer-chat']).toBe(false);
      await switches({ changes: [set(BUYER_CHAT, 'on', 1)] });
      expect(await reviewRevert(BUYER_CHAT, 'off', 'on')).toBe('reverted');
      expect((await controls()).capabilities['assistant.buyer-chat']).toBe(false);
    });

    it("spends a two-step code to switch the writer's module switch on, never to switch it off", async () => {
      const changeAi = (input: Record<string, unknown>) =>
        new ChangeAiSetting(gate, deps).execute(adminCtx(), input);
      proofLeft = false;
      expect(
        await changeAi({ code: 'ai-description-writer', value: 'on', expectedVersion: 0 }),
      ).toEqual({
        ok: false,
        error: { code: 'second-factor.required', actionKey: 'settings.ai-capability.resume' },
      });
      expect(store.written).toHaveLength(0);
      proofLeft = true;
      const on = await changeAi({ code: 'ai-description-writer', value: 'on', expectedVersion: 0 });
      expect(on.ok && on.value.version).toBe(1);
      expect(spentProofs).toEqual(['settings.ai-capability.resume']);
      // A stale version spends no proof.
      const stale = await changeAi({
        code: 'ai-description-writer',
        value: 'on',
        expectedVersion: 0,
      });
      expect(!stale.ok && stale.error.code).toBe('settings.conflict');
      proofLeft = false;
      const off = await changeAi({
        code: 'ai-description-writer',
        value: 'off',
        expectedVersion: 1,
      });
      expect(off.ok).toBe(true);
      expect(spentProofs).toEqual(['settings.ai-capability.resume']);
    });

    it('lists the latest changes of one setting, newest first, with the admin and which is in force', async () => {
      await limits({ changes: [set('ai-cap-market-day', '100')] });
      await limits({ changes: [set('ai-cap-market-day', '50', 1)] });
      await limits({ changes: [set('ai-cap-market-day', '25', 2)] });
      const read = await gatewayHistory({ code: 'ai-cap-market-day' });
      expect(
        read.ok &&
          read.value.map((row) => [row.version, row.previousValue, row.value, row.current]),
      ).toEqual([
        [3, '50', '25', true],
        [2, '100', '50', false],
        [1, null, '100', false],
      ]);
      expect(read.ok && read.value[0]).toMatchObject({ changedBy: 'Leila Admin', note: null });
      const two = await gatewayHistory({ code: 'ai-cap-market-day', limit: 2 });
      expect(two.ok && two.value.map((row) => row.version)).toEqual([3, 2]);
      // The models page reads only its own codes, and the gateway page only its own.
      expect(
        !(await modelsHistory({ code: 'ai-cap-market-day' })).ok &&
          (await gatewayHistory({ code: 'ai-models-chat' })).ok === false,
      ).toBe(true);
      for (const limit of [0, 51, '5', 1.5]) {
        const refused = await gatewayHistory({ code: 'ai-cap-market-day', limit });
        expect(!refused.ok && refused.error.code).toBe('validation.failed');
      }
    });

    it("never reads another Market's history", async () => {
      await limits({ changes: [set('ai-cap-market-day', '100')] });
      const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
      const otherAdmin = testCallContext(
        other,
        testAuthenticatedActor(other, {
          population: 'admin',
          accountId: ADMIN,
          sessionId: id<'Session'>(0x64),
          sellerId: null,
        }),
        'settings-other-abcd',
      );
      expect(await gatewayHistory({ code: 'ai-cap-market-day' }, otherAdmin)).toEqual({
        ok: true,
        value: [],
      });
      expect(
        await revertGateway(
          { code: 'ai-cap-market-day', version: 1, expectedVersion: 0 },
          otherAdmin,
        ),
      ).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'version', code: 'value' }] },
      });
    });

    it('reverts as a forward change that always spends the revert code, and may allow more AI', async () => {
      await limits({ changes: [set('ai-cap-market-day', '500')] });
      await limits({ changes: [set('ai-cap-market-day', '100', 1)] });
      spentProofs = [];
      proofLeft = false;
      const refused = await revertGateway({
        code: 'ai-cap-market-day',
        version: 1,
        expectedVersion: 2,
      });
      expect(refused).toEqual({
        ok: false,
        error: { code: 'second-factor.required', actionKey: 'settings.ai-settings.revert' },
      });
      expect(store.written).toHaveLength(2);
      proofLeft = true;
      const reverted = await revertGateway({
        code: 'ai-cap-market-day',
        version: 1,
        expectedVersion: 2,
      });
      expect(reverted.ok && [reverted.value.value, reverted.value.version]).toEqual(['500', 3]);
      // The raise came back with the revert's own code, not the Limits tab's.
      expect(spentProofs).toEqual(['settings.ai-settings.revert']);
      expect((await controls()).caps.marketDay).toBe(500);
      expect(audit.entries.at(-1)).toMatchObject({
        action: 'settings.ai-cap.changed',
        before: { microUsd: 100 },
        after: { microUsd: 500, version: 3 },
      });
      expect(store.written.at(-1)).toMatchObject({
        previousValue: '100',
        value: '500',
        version: 3,
      });
      // Version 0 is the default; a tightening revert spends the code too.
      const toDefault = await revertGateway({
        code: 'ai-cap-market-day',
        version: 0,
        expectedVersion: 3,
      });
      expect(toDefault.ok && toDefault.value.value).toBe('none');
      expect(spentProofs).toEqual(['settings.ai-settings.revert', 'settings.ai-settings.revert']);
    });

    it('refuses a revert to the value already in force before any proof is spent (PR 1375)', async () => {
      await limits({ changes: [set('ai-cap-market-day', '100')] });
      await limits({ changes: [set('ai-cap-market-day', '50', 1)] });
      await limits({ changes: [set('ai-cap-market-day', '100', 2)] });
      spentProofs = [];
      const written = store.written.length;
      const same = {
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'version', code: 'same' }] },
      };
      // Version 1 holds 100, the value in force now; so does version 3 itself.
      expect(
        await revertGateway({ code: 'ai-cap-market-day', version: 1, expectedVersion: 3 }),
      ).toEqual(same);
      expect(
        await revertGateway({ code: 'ai-cap-market-day', version: 3, expectedVersion: 3 }),
      ).toEqual(same);
      // The default while no change was made is the value in force too.
      expect(await revertGateway({ code: BUYER_CHAT, version: 0, expectedVersion: 0 })).toEqual(
        same,
      );
      expect(
        await revertModels({ code: 'ai-models-chat', version: 0, expectedVersion: 0 }),
      ).toEqual(same);
      expect(spentProofs).toEqual([]);
      expect(store.written).toHaveLength(written);
    });

    it('refuses a stale version, a version not in the history, and an unknown code', async () => {
      await switches({ changes: [set(BUYER_CHAT, 'off')] });
      expect(await revertGateway({ code: BUYER_CHAT, version: 0, expectedVersion: 0 })).toEqual({
        ok: false,
        error: { code: 'settings.conflict' },
      });
      expect(await revertGateway({ code: BUYER_CHAT, version: 7, expectedVersion: 1 })).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'version', code: 'value' }] },
      });
      for (const input of [
        { code: 'ai-models-chat', version: 0, expectedVersion: 1 },
        { code: BUYER_CHAT, version: -1, expectedVersion: 1 },
        { code: BUYER_CHAT, version: 0, expectedVersion: '1' },
      ]) {
        const refused = await revertGateway(input);
        expect(!refused.ok && refused.error.code).toBe('validation.failed');
      }
      expect(spentProofs).toEqual([]);
      expect(
        await revertGateway(
          { code: BUYER_CHAT, version: 0, expectedVersion: 1 },
          actingAs(adminCtx()),
        ),
      ).toEqual({ ok: false, error: { code: 'access.denied' } });
      expect((await controls()).capabilities['assistant.buyer-chat']).toBe(false);
    });

    it('keeps the page checks on a revert: the chat day cap never above its month, a reason for the stop', async () => {
      await limits({ changes: [set('ai-cap-buyer-chat-day', '300')] });
      await limits({
        changes: [set('ai-cap-buyer-chat-day', '100', 1), set('ai-cap-buyer-chat-month', '200')],
      });
      const above = await revertGateway({
        code: 'ai-cap-buyer-chat-day',
        version: 1,
        expectedVersion: 2,
      });
      expect(above).toEqual({
        ok: false,
        error: {
          code: 'validation.failed',
          fields: [{ path: 'ai-cap-buyer-chat-day', code: 'range' }],
        },
      });
      await aiStop({ value: 'on', expectedVersion: 0, note: 'Leak suspected' });
      const noReason = await revertGateway({
        code: 'ai-gateway-emergency-stop',
        version: 0,
        expectedVersion: 1,
      });
      expect(noReason).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'note', code: 'required' }] },
      });
      const spentBefore = spentProofs.length;
      const resumed = await revertGateway({
        code: 'ai-gateway-emergency-stop',
        version: 0,
        expectedVersion: 1,
        note: 'Leak fixed',
      });
      expect(resumed.ok && resumed.value.value).toBe('off');
      expect(spentProofs.slice(spentBefore)).toEqual(['settings.ai-settings.revert']);
      expect(store.written.at(-1)).toMatchObject({ value: 'off', note: 'Leak fixed' });
    });

    it('runs the model list checks again on a revert of the models page', async () => {
      // Saved while both families could be chosen; `fam-b` has since been retired.
      store.rows.set(`${market.marketId}/ai-models-chat`, {
        code: 'ai-models-chat',
        value: 'fam-b',
        version: 1,
        updatedAt: T0,
        updatedBy: ADMIN,
      });
      store.written.push({
        code: 'ai-models-chat',
        value: 'fam-b',
        previousValue: null,
        version: 1,
        changedAt: T0,
        changedBy: ADMIN,
        note: null,
      });
      store.writtenIn.push(market.marketId);
      const history = await modelsHistory({ code: 'ai-models-chat' });
      expect(history.ok && history.value.map((row) => [row.version, row.value])).toEqual([
        [1, 'fam-b'],
      ]);
      store.rows.set(`${market.marketId}/ai-models-chat`, {
        code: 'ai-models-chat',
        value: 'fam-a',
        version: 2,
        updatedAt: T0,
        updatedBy: ADMIN,
      });
      const refused = await revertModels({
        code: 'ai-models-chat',
        version: 1,
        expectedVersion: 2,
      });
      expect(refused).toEqual({
        ok: false,
        error: {
          code: 'validation.failed',
          fields: [{ path: 'ai-models-chat.0', code: 'retired' }],
        },
      });
      expect(spentProofs).toEqual([]);
      const toNone = await revertModels({ code: 'ai-models-chat', version: 0, expectedVersion: 2 });
      expect(toNone.ok && toNone.value.value).toBe('none');
      expect(spentProofs).toEqual(['settings.ai-settings.revert']);
    });

    it('pages the history of one setting with before (revision history phase 3)', async () => {
      for (const version of [1, 2, 3]) {
        store.written.push({
          code: 'ai-models-chat',
          value: `fam-${version}`,
          previousValue: version === 1 ? null : `fam-${version - 1}`,
          version,
          changedAt: T0,
          changedBy: ADMIN,
          note: null,
        });
        store.writtenIn.push(market.marketId);
      }
      const first = await modelsHistory({ code: 'ai-models-chat', limit: 2 });
      expect(first.ok && first.value.map((row) => row.version)).toEqual([3, 2]);
      const next = await modelsHistory({ code: 'ai-models-chat', limit: 2, before: 2 });
      expect(next.ok && next.value.map((row) => row.version)).toEqual([1]);
      for (const before of [0, -1, 1.5, '2']) {
        expect(await modelsHistory({ code: 'ai-models-chat', before })).toEqual({
          ok: false,
          error: { code: 'validation.failed', fields: [{ path: 'before', code: 'type' }] },
        });
      }
    });
  });
  describe('the in-house model stages (G6b, docs/design/domain/platform-ai.md section 8, Tab 2)', () => {
    /**
     * The Mondapac Intelligence tab's server checks, faked so every stage can be walked: `house-1`
     * and `house-2` are usable, `house-old` is not evaluated, `fam-a` is an external model; a stage
     * other than off needs a model and its own share. The real stage rules (stages not served yet,
     * no shadow without the owner's approval) are tested on platform/ai's own file.
     */
    class FakeInHouse implements Pick<AiModelChoices, 'checkInHouse' | 'inHouseOptions' | 'check'> {
      readonly checked: [string, string, InHouseTaskPage][] = [];
      checkInHouse(marketId: string, task: string, page: InHouseTaskPage) {
        this.checked.push([marketId, task, page]);
        const live = page.stage !== 'off';
        const familyProblem =
          page.family === null || ['house-1', 'house-2'].includes(page.family)
            ? null
            : page.family === 'fam-a'
              ? ('external-model' as const)
              : ('not-evaluated' as const);
        return {
          stage: live && page.family === null ? ('no-model' as const) : null,
          family: live || familyProblem === 'external-model' ? familyProblem : null,
          shadowPercent:
            page.stage === 'shadow' && page.shadowPercent === 0 ? ('no-share' as const) : null,
          rolloutPercent:
            page.stage === 'percent' && page.rolloutPercent === 0 ? ('no-share' as const) : null,
        };
      }
      inHouseOptions() {
        return {
          chat: [{ family: 'house-1', problem: null }],
          extract: [],
          write: [{ family: 'house-old', problem: 'not-evaluated' as const }],
          vision: [{ family: 'house-1', problem: 'task-unsupported' as const }],
        };
      }
      check() {
        return { list: [], saver: null };
      }
    }
    /** The latest rollbacks (G6e2): records the change times it was asked with. */
    class FakeRollbacks implements Pick<InHouseRollbackStatusRead, 'status'> {
      readonly asked: unknown[] = [];
      status(_market: MarketContext, changedAt: Readonly<Record<string, Temporal.Instant>>) {
        this.asked.push(changedAt);
        const rolledBackAt = T0.add({ minutes: 5 });
        return Promise.resolve([
          {
            task: 'write',
            family: 'house-1',
            stage: 'percent' as const,
            reason: 'guard' as const,
            calls: 200,
            failures: 1,
            guardRejected: 30,
            errorsLimitPermille: 20,
            guardLimitPermille: 10,
            minSample: 200,
            rolledBackAt,
            heldOff:
              changedAt['write'] === undefined ||
              Temporal.Instant.compare(rolledBackAt, changedAt['write']) >= 0,
          },
        ]);
      }
    }
    let choices: FakeInHouse;
    let rollbacks: FakeRollbacks;
    beforeEach(() => {
      choices = new FakeInHouse();
      rollbacks = new FakeRollbacks();
    });
    const view = () => new ViewAiInHouse(gate, deps, choices, rollbacks).execute(adminCtx(), {});
    const change = (input: Record<string, unknown>, context = adminCtx()) =>
      new ChangeAiInHouse(gate, deps, choices).execute(context, input);
    const set = (codeOf: string, value: unknown, expectedVersion = 0) => ({
      code: codeOf,
      value,
      expectedVersion,
    });
    const STEP_UP = 'settings.ai-in-house.raise';
    const fields = (result: Awaited<ReturnType<typeof change>>) =>
      !result.ok && result.error.code === 'validation.failed' ? result.error.fields : null;
    /** The stored rows of the Market as a code-to-value map. */
    const stored = () =>
      new Map(
        [...store.rows.entries()]
          .filter(([key]) => key.startsWith(`${market.marketId}/`))
          .map(([, row]) => [row.code, row.value]),
      );

    it('shows every stage off, no model, no share and the default rollback limits', async () => {
      const viewed = await view();
      expect(
        viewed.ok &&
          viewed.value.settings.map(({ code, value, version }) => [code, value, version]),
      ).toEqual([
        ['ai-in-house-stage-chat', 'off', 0],
        ['ai-in-house-stage-extract', 'off', 0],
        ['ai-in-house-stage-write', 'off', 0],
        ['ai-in-house-stage-vision', 'off', 0],
        ['ai-in-house-model-chat', 'none', 0],
        ['ai-in-house-model-extract', 'none', 0],
        ['ai-in-house-model-write', 'none', 0],
        ['ai-in-house-model-vision', 'none', 0],
        ['ai-in-house-shadow-chat', '0', 0],
        ['ai-in-house-shadow-extract', '0', 0],
        ['ai-in-house-shadow-write', '0', 0],
        ['ai-in-house-shadow-vision', '0', 0],
        ['ai-in-house-rollout-chat', '0', 0],
        ['ai-in-house-rollout-extract', '0', 0],
        ['ai-in-house-rollout-write', '0', 0],
        ['ai-in-house-rollout-vision', '0', 0],
        ['ai-in-house-rollback-errors', '20', 0],
        ['ai-in-house-rollback-guard', '10', 0],
        ['ai-in-house-rollback-sample', '200', 0],
      ]);
      expect(viewed.ok && viewed.value.options.write).toEqual([
        { family: 'house-old', problem: 'not-evaluated' },
      ]);
    });

    it("shows each task type's latest rollback, held off until an admin changes the task type after it (G6e2)", async () => {
      // Never changed: held off, and asked with no change time.
      let viewed = await view();
      expect(rollbacks.asked).toEqual([{}]);
      expect(viewed.ok && viewed.value.rollbacks).toEqual([
        expect.objectContaining({ task: 'write', reason: 'guard', heldOff: true }),
      ]);
      // A change of the shadow share alone does not lift it: only stage, model or percent share.
      deps = { ...deps, clock: new FixedClock(T0.add({ minutes: 10 })) };
      proofLeft = true;
      expect((await change({ changes: [set('ai-in-house-shadow-write', '1')] })).ok).toBe(true);
      viewed = await view();
      expect(rollbacks.asked.at(-1)).toEqual({});
      expect(viewed.ok && viewed.value.rollbacks[0]?.heldOff).toBe(true);
      // A change of the percent share after the rollback lifts it.
      proofLeft = true;
      expect((await change({ changes: [set('ai-in-house-rollout-write', '5')] })).ok).toBe(true);
      viewed = await view();
      expect(rollbacks.asked.at(-1)).toEqual({ write: T0.add({ minutes: 10 }) });
      expect(viewed.ok && viewed.value.rollbacks[0]?.heldOff).toBe(false);
    });

    it('needs the two-step code to start a stage, choose a model or raise a share, and saves nothing without it', async () => {
      for (const changes of [
        [set('ai-in-house-model-chat', 'house-1')],
        [
          set('ai-in-house-model-chat', 'house-1'),
          set('ai-in-house-stage-chat', 'shadow'),
          set('ai-in-house-shadow-chat', '5'),
        ],
        [set('ai-in-house-shadow-write', '1')],
        [set('ai-in-house-rollout-write', '10')],
        [set('ai-in-house-rollback-errors', '21')],
        [set('ai-in-house-rollback-guard', '11')],
        [set('ai-in-house-rollback-sample', '201')],
      ]) {
        proofLeft = false;
        expect(await change({ changes })).toEqual({
          ok: false,
          error: { code: 'second-factor.required', actionKey: STEP_UP },
        });
      }
      expect(store.written).toHaveLength(0);
      proofLeft = true;
      const saved = await change({
        changes: [
          set('ai-in-house-model-chat', 'house-1'),
          set('ai-in-house-stage-chat', 'shadow'),
          set('ai-in-house-shadow-chat', '5'),
        ],
      });
      expect(
        saved.ok && saved.value.map(({ code, value, version }) => [code, value, version]),
      ).toEqual([
        ['ai-in-house-model-chat', 'house-1', 1],
        ['ai-in-house-stage-chat', 'shadow', 1],
        ['ai-in-house-shadow-chat', '5', 1],
      ]);
      // One proof for the whole page, spent after the checks.
      expect(spentProofs).toEqual([STEP_UP]);
    });

    it('switches a stage off, lowers a share and tightens a rollback limit without a code', async () => {
      await change({
        changes: [
          set('ai-in-house-model-write', 'house-1'),
          set('ai-in-house-stage-write', 'percent'),
          set('ai-in-house-rollout-write', '20'),
        ],
      });
      spentProofs = [];
      proofLeft = false;
      const lowered = await change({ changes: [set('ai-in-house-rollout-write', '5', 1)] });
      expect(lowered.ok).toBe(true);
      const off = await change({ changes: [set('ai-in-house-stage-write', 'off', 1)] });
      expect(off.ok).toBe(true);
      const tighter = await change({
        changes: [
          set('ai-in-house-rollback-errors', '5'),
          set('ai-in-house-rollback-guard', '1'),
          set('ai-in-house-rollback-sample', '100'),
        ],
      });
      expect(tighter.ok).toBe(true);
      // The model may be cleared once the stage is off, also without a code.
      const cleared = await change({ changes: [set('ai-in-house-model-write', 'none', 1)] });
      expect(cleared.ok).toBe(true);
      expect(spentProofs).toEqual([]);
      expect(stored().get('ai-in-house-stage-write')).toBe('off');
      expect(stored().get('ai-in-house-model-write')).toBe('none');
    });

    it('asks the code when moving between two live stages (percent to default)', async () => {
      await change({
        changes: [
          set('ai-in-house-model-chat', 'house-1'),
          set('ai-in-house-stage-chat', 'percent'),
          set('ai-in-house-rollout-chat', '10'),
        ],
      });
      proofLeft = false;
      expect(await change({ changes: [set('ai-in-house-stage-chat', 'default', 1)] })).toEqual({
        ok: false,
        error: { code: 'second-factor.required', actionKey: STEP_UP },
      });
      // Another version of the model is a change too: "roll back to the previous version".
      expect(await change({ changes: [set('ai-in-house-model-chat', 'house-2', 1)] })).toEqual({
        ok: false,
        error: { code: 'second-factor.required', actionKey: STEP_UP },
      });
    });

    it('runs the server checks on the page as it would stand, before any code is spent', async () => {
      proofLeft = false;
      expect(fields(await change({ changes: [set('ai-in-house-stage-chat', 'shadow')] }))).toEqual([
        { path: 'ai-in-house-stage-chat', code: 'no-model' },
        { path: 'ai-in-house-shadow-chat', code: 'no-share' },
      ]);
      expect(
        fields(
          await change({
            changes: [
              set('ai-in-house-model-write', 'house-old'),
              set('ai-in-house-stage-write', 'default'),
            ],
          }),
        ),
      ).toEqual([{ path: 'ai-in-house-model-write', code: 'not-evaluated' }]);
      // An external family is never the in-house model, even while the stage is off.
      expect(
        fields(await change({ changes: [set('ai-in-house-model-extract', 'fam-a')] })),
      ).toEqual([{ path: 'ai-in-house-model-extract', code: 'external-model' }]);
      expect(store.written).toHaveLength(0);
      expect(spentProofs).toEqual([]);
      // The check sees the stored values of the fields not changed.
      proofLeft = true;
      await change({ changes: [set('ai-in-house-model-chat', 'house-1')] });
      await change({
        changes: [set('ai-in-house-stage-chat', 'percent'), set('ai-in-house-rollout-chat', '10')],
      });
      expect(choices.checked.at(-1)).toEqual([
        market.marketId,
        'chat',
        { stage: 'percent', family: 'house-1', shadowPercent: 0, rolloutPercent: 10 },
      ]);
      // A rollback limit alone checks no task type.
      const before = choices.checked.length;
      await change({ changes: [set('ai-in-house-rollback-sample', '300')] });
      expect(choices.checked).toHaveLength(before);
    });

    it('keeps the rollback limits within the server ceiling and the sample floor', async () => {
      for (const [codeOf, value] of [
        ['ai-in-house-rollback-errors', '51'],
        ['ai-in-house-rollback-errors', '0'],
        ['ai-in-house-rollback-guard', '51'],
        ['ai-in-house-rollback-sample', '99'],
        ['ai-in-house-rollback-sample', '10001'],
        ['ai-in-house-rollout-chat', '100'],
        ['ai-in-house-shadow-chat', '101'],
        ['ai-in-house-stage-chat', 'on'],
        ['ai-in-house-model-chat', 'a,b'],
      ] as const) {
        expect(fields(await change({ changes: [set(codeOf, value)] }))).toEqual([
          { path: 'changes.0.value', code: 'value' },
        ]);
      }
      expect(store.written).toHaveLength(0);
    });

    it('audits each change without free text, at high risk where reviewed', async () => {
      await change({
        changes: [
          set('ai-in-house-model-chat', 'house-1'),
          set('ai-in-house-stage-chat', 'shadow'),
          set('ai-in-house-shadow-chat', '5'),
          set('ai-in-house-rollback-errors', '30'),
        ],
      });
      expect(
        audit.entries.map(({ action, targetId, before, after }) => ({
          action,
          targetId,
          before,
          after,
        })),
      ).toEqual([
        {
          action: 'settings.ai-in-house-model.changed',
          targetId: 'ai-in-house-model-chat',
          before: { models: 0 },
          after: { models: 1, versionChanged: false, version: 1 },
        },
        {
          action: 'settings.market-setting.changed',
          targetId: 'ai-in-house-stage-chat',
          before: { value: 'off' },
          after: { value: 'shadow', version: 1 },
        },
        {
          action: 'settings.market-setting.number-changed',
          targetId: 'ai-in-house-shadow-chat',
          before: { value: 0 },
          after: { value: 5, version: 1 },
        },
        {
          action: 'settings.market-setting.number-changed',
          targetId: 'ai-in-house-rollback-errors',
          before: { value: 20 },
          after: { value: 30, version: 1 },
        },
      ]);
    });

    it('audits a change of version of the in-house model as such (a rollback is visible)', async () => {
      await change({ changes: [set('ai-in-house-model-chat', 'house-2')] });
      await change({ changes: [set('ai-in-house-model-chat', 'house-1', 1)] });
      expect(audit.entries.at(-1)).toMatchObject({
        action: 'settings.ai-in-house-model.changed',
        before: { models: 1 },
        after: { models: 1, versionChanged: true, version: 2 },
      });
    });

    it('reads a stored value its definition does not allow as the tightest, in checks and audit', async () => {
      // Rows changed by hand: a stage that is not one, a limit above the ceiling.
      for (const [codeOf, value] of [
        ['ai-in-house-stage-chat', 'live'],
        ['ai-in-house-rollback-errors', '500'],
      ] as const) {
        store.rows.set(`${market.marketId}/${codeOf}`, {
          code: codeOf,
          value,
          version: 1,
          updatedAt: T0,
          updatedBy: ADMIN,
        });
      }
      const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      try {
        // The stage reads as off, so a share alone saves (Mohammad, G6b review 3).
        proofLeft = true;
        const share = await change({ changes: [set('ai-in-house-shadow-chat', '3')] });
        expect(share.ok).toBe(true);
        expect(choices.checked.at(-1)?.[2]).toMatchObject({ stage: 'off', shadowPercent: 3 });
        // The limit is audited from its safe value (1), as the step-up rule reads it.
        spentProofs = [];
        const limit = await change({ changes: [set('ai-in-house-rollback-errors', '2', 1)] });
        expect(limit.ok).toBe(true);
        expect(spentProofs).toEqual([STEP_UP]);
        expect(audit.entries.at(-1)).toMatchObject({
          targetId: 'ai-in-house-rollback-errors',
          before: { value: 1 },
          after: { value: 2 },
        });
      } finally {
        error.mockRestore();
      }
    });

    it('is refused in an acting-as session', async () => {
      expect(
        await change({ changes: [set('ai-in-house-stage-chat', 'off')] }, actingAs(adminCtx())),
      ).toEqual({ ok: false, error: { code: 'access.denied' } });
    });

    it('never lets a rejected review start a stage again or raise a share (the review revert)', async () => {
      const reviewRevert = (subjectRef: string, before: string, after: string) =>
        new SettingsReverter(deps).revert(adminCtx(), {
          requestId: id<'SystemRequest'>(0x5e6),
          subjectRef,
          before: { value: before },
          after: { value: after },
        });
      await change({
        changes: [
          set('ai-in-house-model-chat', 'house-1'),
          set('ai-in-house-stage-chat', 'percent'),
          set('ai-in-house-rollout-chat', '10'),
        ],
      });
      await change({
        changes: [set('ai-in-house-stage-chat', 'off', 1), set('ai-in-house-rollout-chat', '5', 1)],
      });
      expect(await reviewRevert('ai-in-house-stage-chat', 'percent', 'off')).toBe('not-permitted');
      expect(await reviewRevert('ai-in-house-rollout-chat', '10', '5')).toBe('not-permitted');
      // Nor does it take the model away from a live stage, or set its share to 0 (Hassan, G6b
      // review 1); once the stage is off, it goes ahead.
      await change({ changes: [set('ai-in-house-stage-chat', 'percent', 2)] });
      expect(await reviewRevert('ai-in-house-model-chat', 'none', 'house-1')).toBe('not-permitted');
      await change({ changes: [set('ai-in-house-rollout-chat', '7', 2)] });
      expect(await reviewRevert('ai-in-house-rollout-chat', '0', '7')).toBe('not-permitted');
      await change({ changes: [set('ai-in-house-stage-chat', 'off', 3)] });
      expect(await reviewRevert('ai-in-house-model-chat', 'none', 'house-1')).toBe('reverted');
      // Tightening back goes ahead: a rejected raise of the sample is undone.
      await change({ changes: [set('ai-in-house-rollback-sample', '400')] });
      expect(await reviewRevert('ai-in-house-rollback-sample', '200', '400')).toBe('reverted');
      expect(stored().get('ai-in-house-rollback-sample')).toBe('200');
    });
  });

  describe('Order acceptance (seller accept flow, phase 2)', () => {
    const config = markets.get(market.marketId).sellers!.storeHours;
    const initial = () => storeHoursDefaultOf(config);
    const saveAcceptance = (input: Record<string, unknown>, context = adminCtx()) =>
      new ChangeOrderAcceptanceSettings(gate, deps, initial).execute(context, input);
    const system = () => testCallContext(market, 'system', 'settings-sys-acpt');
    const facade = () =>
      new SettingsFacadeImplementation(
        new ReadAiDescriptionWriter(gate, deps),
        new ReadCartMode(gate, deps),
        new ReadMonthlyRevenueTarget(gate, deps),
        undefined,
        undefined,
        new ReadOrderAcceptance(gate, deps),
        new ReadPublicOrderAcceptance(gate, deps),
      );

    it('shows Manual and the launch times with version 0 before any change', async () => {
      const view = await new ViewOrderAcceptanceSettings(gate, deps, initial).execute(
        adminCtx(),
        {},
      );
      expect(
        view.ok && view.value.map(({ code, value, version }) => [code, value, version]),
      ).toEqual([
        ['order-acceptance-mode', 'manual', 0],
        ['order-acceptance-fast-minutes', '30', 0],
        ['order-acceptance-business-minutes', '120', 0],
        ['order-acceptance-fast-target-minutes', '10', 0],
        ['order-acceptance-business-target-minutes', '60', 0],
        ['order-acceptance-business-days', '1,2,3,4,5,6', 0],
        ['order-acceptance-opens', '09:00', 0],
        ['order-acceptance-closes', '18:00', 0],
        ['order-ready-grace-hours', '24', 0],
        ['order-acceptance-reminder-minutes', '10', 0],
        // The stores' own hours: off, and the limits at this Market's config values.
        ['order-acceptance-store-hours', 'off', 0],
        ['store-hours-pause-max-hours', String(config.pauseMaxMinutes / 60), 0],
        ['store-hours-busy-steps', config.busyStepsMinutes.join(','), 0],
        ['store-hours-closed-days-max', String(config.closedDaysMax), 0],
        ['store-hours-pickup-days-ahead', String(config.pickupDaysAheadMax), 0],
        ['store-hours-periods-per-day', String(config.periodsPerDayMax), 0],
        ['store-hours-special-days', String(config.specialDaysMax), 0],
      ]);
    });

    it('hands the defaults to the system actor through the facade', async () => {
      expect(await facade().orderAcceptance(system())).toEqual({
        mode: 'manual',
        fastMinutes: 30,
        businessMinutes: 120,
        fastTargetMinutes: 10,
        businessTargetMinutes: 60,
        businessHours: { days: [1, 2, 3, 4, 5, 6], open: '09:00', close: '18:00' },
        readyGraceHours: 24,
        reminderMinutes: 10,
        storeHoursEnabled: false,
      });
    });

    it("reads the switch of the stores' own hours strictly: on only when stored as on (ADR-0064)", async () => {
      const code = 'order-acceptance-store-hours';
      const stored = (value: string) =>
        store.rows.set(`${market.marketId}/${code}`, {
          code,
          value,
          version: 1,
          updatedAt: T0,
          updatedBy: ADMIN,
        });
      stored('on');
      expect((await facade().orderAcceptance(system()))?.storeHoursEnabled).toBe(true);
      expect((await facade().orderAcceptance(anonymous))?.storeHoursEnabled).toBe(true);
      stored('maybe');
      expect(await facade().orderAcceptance(system())).toBeNull();
    });

    it('hands the same answer to a buyer or a visitor at checkout through the public twin', async () => {
      const forSystem = await facade().orderAcceptance(system());
      expect(forSystem).not.toBeNull();
      for (const context of [anonymous, sellerCtx(), adminCtx()]) {
        expect(await facade().orderAcceptance(context)).toEqual(forSystem);
      }
      expect(ReadOrderAcceptance.access.rule).toEqual({ kind: 'system' });
      expect(ReadPublicOrderAcceptance.access.rule).toEqual({ kind: 'anonymous' });
    });

    it('saves a page with a fresh two-step code, audited per setting, and the facade reads it', async () => {
      const saved = await saveAcceptance({
        changes: [
          { code: 'order-acceptance-mode', value: 'automatic', expectedVersion: 0 },
          { code: 'order-acceptance-fast-minutes', value: 15, expectedVersion: 0 },
          { code: 'order-acceptance-business-days', value: '1,2,3,4,5', expectedVersion: 0 },
          { code: 'order-acceptance-opens', value: '08:30', expectedVersion: 0 },
          { code: 'order-ready-grace-hours', value: '48', expectedVersion: 0 },
          { code: 'order-acceptance-reminder-minutes', value: 5, expectedVersion: 0 },
        ],
      });
      expect(saved.ok && saved.value.map(({ code, value }) => [code, value])).toEqual([
        ['order-acceptance-mode', 'automatic'],
        ['order-acceptance-fast-minutes', '15'],
        ['order-acceptance-business-days', '1,2,3,4,5'],
        ['order-acceptance-opens', '08:30'],
        ['order-ready-grace-hours', '48'],
        ['order-acceptance-reminder-minutes', '5'],
      ]);
      expect(spentProofs).toEqual(['settings.order-acceptance.change']);
      // Every save of the page holds its lock, so a parallel save checks the hours it commits.
      expect(store.locked).toEqual([`${market.marketId}/order-acceptance`]);
      expect(audit.entries.map((entry) => entry.targetId)).toEqual([
        'order-acceptance-mode',
        'order-acceptance-fast-minutes',
        'order-acceptance-business-days',
        'order-acceptance-opens',
        'order-ready-grace-hours',
        'order-acceptance-reminder-minutes',
      ]);
      // Each entry is one the audit writer accepts (settings-audit-targets.spec.ts): the days as
      // numbers and the times as minutes after midnight, never the stored text.
      expect(audit.entries.map(({ action, before, after }) => [action, before, after])).toEqual([
        [
          'settings.market-setting.changed',
          { value: 'manual' },
          { value: 'automatic', version: 1 },
        ],
        ['settings.market-setting.number-changed', { value: 30 }, { value: 15, version: 1 }],
        [
          'settings.order-acceptance-business-days.changed',
          { days: [1, 2, 3, 4, 5, 6] },
          { days: [1, 2, 3, 4, 5], version: 1 },
        ],
        [
          'settings.order-acceptance-hours.changed',
          { minuteOfDay: 540 },
          { minuteOfDay: 510, version: 1 },
        ],
        ['settings.market-setting.number-changed', { value: 24 }, { value: 48, version: 1 }],
        ['settings.market-setting.number-changed', { value: 10 }, { value: 5, version: 1 }],
      ]);
      expect(await facade().orderAcceptance(system())).toEqual({
        mode: 'automatic',
        fastMinutes: 15,
        businessMinutes: 120,
        fastTargetMinutes: 10,
        businessTargetMinutes: 60,
        businessHours: { days: [1, 2, 3, 4, 5], open: '08:30', close: '18:00' },
        readyGraceHours: 48,
        reminderMinutes: 5,
        storeHoursEnabled: false,
      });
    });

    it('saves nothing without a fresh two-step code', async () => {
      proofLeft = false;
      expect(
        await saveAcceptance({
          changes: [{ code: 'order-acceptance-mode', value: 'automatic', expectedVersion: 0 }],
        }),
      ).toEqual({
        ok: false,
        error: { code: 'second-factor.required', actionKey: 'settings.order-acceptance.change' },
      });
      expect(store.written).toHaveLength(0);
    });

    it.each([
      ['a mode outside the list', { code: 'order-acceptance-mode', value: 'sometimes' }],
      ['fast minutes below 5', { code: 'order-acceptance-fast-minutes', value: '4' }],
      ['fast minutes above a day', { code: 'order-acceptance-fast-minutes', value: '1441' }],
      ['business minutes below 15', { code: 'order-acceptance-business-minutes', value: '14' }],
      ['a target of 0 minutes', { code: 'order-acceptance-fast-target-minutes', value: '0' }],
      ['a fractional target', { code: 'order-acceptance-business-target-minutes', value: '1.5' }],
      ['a grace of 0 hours', { code: 'order-ready-grace-hours', value: '0' }],
      ['a grace above a week', { code: 'order-ready-grace-hours', value: '169' }],
      ['a negative reminder', { code: 'order-acceptance-reminder-minutes', value: '-1' }],
      ['a reminder above a day', { code: 'order-acceptance-reminder-minutes', value: '1440' }],
      ['days out of order', { code: 'order-acceptance-business-days', value: '3,1' }],
      ['a day named twice', { code: 'order-acceptance-business-days', value: '1,1' }],
      ['a day 8', { code: 'order-acceptance-business-days', value: '1,8' }],
      ['an empty day list', { code: 'order-acceptance-business-days', value: '' }],
      ['a doubled comma', { code: 'order-acceptance-business-days', value: '1,,3' }],
      ['a time without minutes', { code: 'order-acceptance-opens', value: '9' }],
      ['a time past midnight', { code: 'order-acceptance-closes', value: '24:00' }],
      ['a setting of another page', { code: 'list-paging', value: 'prev-next' }],
      [
        'a store hours switch between on and off',
        { code: 'order-acceptance-store-hours', value: 'auto' },
      ],
      ['a longest pause of 0 hours', { code: 'store-hours-pause-max-hours', value: '0' }],
      ['a longest pause above a week', { code: 'store-hours-pause-max-hours', value: '169' }],
      ['busy steps out of order', { code: 'store-hours-busy-steps', value: '30,15' }],
      ['a busy step named twice', { code: 'store-hours-busy-steps', value: '15,15' }],
      ['a busy step below 5 minutes', { code: 'store-hours-busy-steps', value: '4,15' }],
      ['a busy step above 4 hours', { code: 'store-hours-busy-steps', value: '15,241' }],
      ['seven busy steps', { code: 'store-hours-busy-steps', value: '5,10,15,20,25,30,35' }],
      ['no busy step', { code: 'store-hours-busy-steps', value: '' }],
      ['busy steps with spaces', { code: 'store-hours-busy-steps', value: '15, 30' }],
      ['a closing above 46 days', { code: 'store-hours-closed-days-max', value: '47' }],
      ['pickup days below a week', { code: 'store-hours-pickup-days-ahead', value: '6' }],
      ['pickup days above 30', { code: 'store-hours-pickup-days-ahead', value: '31' }],
      ['13 periods a day', { code: 'store-hours-periods-per-day', value: '13' }],
      ['101 special days', { code: 'store-hours-special-days', value: '101' }],
    ])('refuses %s and saves nothing', async (_name, change) => {
      const refused = await saveAcceptance({ changes: [{ ...change, expectedVersion: 0 }] });
      expect(!refused.ok && refused.error.code).toBe('validation.failed');
      expect(store.written).toHaveLength(0);
      expect(spentProofs).toEqual([]);
    });

    describe("the stores' own hours (ADR-0064 decision 10, seller panel upgrade PR 1.7)", () => {
      const limitsReader = () =>
        new SettingsFacadeImplementation(
          new ReadAiDescriptionWriter(gate, deps),
          new ReadCartMode(gate, deps),
          new ReadMonthlyRevenueTarget(gate, deps),
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          new ReadStoreHoursLimits(
            gate,
            deps,
            ({ market: own }) => markets.get(own.marketId).sellers?.storeHours,
          ),
        );
      const set = (code: string, value: string, expectedVersion = 0) => ({
        code,
        value,
        expectedVersion,
      });
      const revert = (subjectRef: string, before: string, after: string) =>
        new SettingsReverter(deps).revert(adminCtx(), {
          requestId: id<'SystemRequest'>(0x5e7),
          subjectRef,
          before: { value: before },
          after: { value: after },
        });
      const fromConfig = {
        periodsPerDayMax: config.periodsPerDayMax,
        specialDaysMax: config.specialDaysMax,
        pauseMaxMinutes: config.pauseMaxMinutes,
        busyStepsMinutes: config.busyStepsMinutes,
        closedDaysMax: config.closedDaysMax,
        pickupDaysAheadMax: config.pickupDaysAheadMax,
      };

      it("answers the Market's config values until an admin saves a limit, then that limit alone", async () => {
        for (const context of [anonymous, sellerCtx(), adminCtx()]) {
          expect(await limitsReader().storeHoursLimits(context)).toEqual(fromConfig);
        }
        // No job reads the limits, so there is no system twin.
        expect(await limitsReader().storeHoursLimits(system())).toBeNull();
        const saved = await saveAcceptance({
          changes: [
            set('store-hours-pause-max-hours', '12'),
            set('store-hours-busy-steps', '5,20,240'),
          ],
        });
        expect(saved.ok).toBe(true);
        expect(await limitsReader().storeHoursLimits(sellerCtx())).toEqual({
          ...fromConfig,
          pauseMaxMinutes: 720,
          busyStepsMinutes: [5, 20, 240],
        });
        // Audited as numbers, from the Market's own initial value.
        expect(audit.entries.map(({ action, before, after }) => [action, before, after])).toEqual([
          [
            'settings.market-setting.number-changed',
            { value: config.pauseMaxMinutes / 60 },
            { value: 12, version: 1 },
          ],
          [
            'settings.store-hours-busy-steps.changed',
            { minutes: config.busyStepsMinutes },
            { minutes: [5, 20, 240], version: 1 },
          ],
        ]);
        expect(spentProofs).toEqual(['settings.order-acceptance.change']);
      });

      it('answers nothing, never a guess, when a limit is unreadable or not allowed', async () => {
        const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
        try {
          store.failReads = true;
          expect(await limitsReader().storeHoursLimits(sellerCtx())).toBeNull();
          store.failReads = false;
          store.rows.set(`${market.marketId}/store-hours-busy-steps`, {
            code: 'store-hours-busy-steps',
            value: '30,15',
            version: 1,
            updatedAt: T0,
            updatedBy: ADMIN,
          });
          expect(await limitsReader().storeHoursLimits(sellerCtx())).toBeNull();
        } finally {
          warn.mockRestore();
        }
      });

      it('refuses more special periods than an audit row holds, counting the value in force', async () => {
        // Four periods a day in both Markets: 64 special days fit, 65 do not.
        expect(config.periodsPerDayMax).toBe(4);
        const days = await saveAcceptance({ changes: [set('store-hours-special-days', '65')] });
        expect(!days.ok && days.error).toEqual({
          code: 'validation.failed',
          fields: [{ path: 'store-hours-special-days', code: 'too-many-special-periods' }],
        });
        const periods = await saveAcceptance({
          changes: [set('store-hours-periods-per-day', '5')],
        });
        expect(!periods.ok && periods.error).toEqual({
          code: 'validation.failed',
          fields: [{ path: 'store-hours-periods-per-day', code: 'too-many-special-periods' }],
        });
        expect(spentProofs).toEqual([]);
        expect(
          (await saveAcceptance({ changes: [set('store-hours-special-days', '64')] })).ok,
        ).toBe(true);
      });

      it('switches the hours on with a two-step code; a rejected review only ever switches them off', async () => {
        const code = 'order-acceptance-store-hours';
        expect((await saveAcceptance({ changes: [set(code, 'on')] })).ok).toBe(true);
        expect(spentProofs).toEqual(['settings.order-acceptance.change']);
        expect((await facade().orderAcceptance(anonymous))?.storeHoursEnabled).toBe(true);
        expect(await revert(code, 'off', 'on')).toBe('reverted');
        expect((await facade().orderAcceptance(anonymous))?.storeHoursEnabled).toBe(false);
        expect(await revert(code, 'on', 'off')).toBe('not-permitted');
      });

      it('does not restore a limit that no longer fits beside the other', async () => {
        await saveAcceptance({ changes: [set('store-hours-special-days', '20')] });
        await saveAcceptance({ changes: [set('store-hours-periods-per-day', '12')] });
        store.locked.length = 0;
        expect(await revert('store-hours-special-days', '60', '20')).toBe('not-permitted');
        // Checked under the lock of the page, so a save of the other one cannot slip in between.
        expect(store.locked).toEqual([`${code}/order-acceptance`]);
        expect(await revert('store-hours-periods-per-day', '4', '12')).toBe('reverted');
        expect(await revert('store-hours-special-days', '60', '20')).toBe('reverted');
      });
    });

    it('accepts every day of the week and the bounds themselves', async () => {
      const saved = await saveAcceptance({
        changes: [
          { code: 'order-acceptance-business-days', value: '1,2,3,4,5,6,7', expectedVersion: 0 },
          { code: 'order-acceptance-fast-minutes', value: '1440', expectedVersion: 0 },
          { code: 'order-acceptance-business-minutes', value: 15, expectedVersion: 0 },
          { code: 'order-acceptance-fast-target-minutes', value: '1', expectedVersion: 0 },
          { code: 'order-acceptance-business-target-minutes', value: '15', expectedVersion: 0 },
          { code: 'order-ready-grace-hours', value: '168', expectedVersion: 0 },
        ],
      });
      expect(saved.ok).toBe(true);
    });

    it('refuses a target longer than its acceptance time, counting the stored one', async () => {
      // The fast time in force is 30 minutes: a target of 31 is refused on its own field.
      const target = await saveAcceptance({
        changes: [
          { code: 'order-acceptance-fast-target-minutes', value: '31', expectedVersion: 0 },
        ],
      });
      expect(!target.ok && target.error).toEqual({
        code: 'validation.failed',
        fields: [{ path: 'order-acceptance-fast-target-minutes', code: 'target-within-time' }],
      });
      // The business target in force is 60: a time of 45 alone is refused on the time's field.
      const time = await saveAcceptance({
        changes: [{ code: 'order-acceptance-business-minutes', value: '45', expectedVersion: 0 }],
      });
      expect(!time.ok && time.error).toEqual({
        code: 'validation.failed',
        fields: [{ path: 'order-acceptance-business-minutes', code: 'target-within-time' }],
      });
      expect(store.written).toHaveLength(0);
      expect(spentProofs).toEqual([]);
      // Equal is allowed.
      const equal = await saveAcceptance({
        changes: [
          { code: 'order-acceptance-fast-target-minutes', value: '30', expectedVersion: 0 },
        ],
      });
      expect(equal.ok).toBe(true);
    });

    it('refuses hours that do not open before they close, counting the stored one', async () => {
      const same = await saveAcceptance({
        changes: [
          { code: 'order-acceptance-opens', value: '12:00', expectedVersion: 0 },
          { code: 'order-acceptance-closes', value: '12:00', expectedVersion: 0 },
        ],
      });
      expect(!same.ok && same.error).toEqual({
        code: 'validation.failed',
        fields: [{ path: 'order-acceptance-closes', code: 'opens-before-closes' }],
      });
      // The closing time in force is 18:00: opening at 19:00 alone is refused on its own field.
      const late = await saveAcceptance({
        changes: [{ code: 'order-acceptance-opens', value: '19:00', expectedVersion: 0 }],
      });
      expect(!late.ok && late.error).toEqual({
        code: 'validation.failed',
        fields: [{ path: 'order-acceptance-opens', code: 'opens-before-closes' }],
      });
      expect(store.written).toHaveLength(0);
      expect(spentProofs).toEqual([]);
    });

    it('refuses a reminder that is not shorter than both acceptance times, counting the stored ones', async () => {
      // Stored: fast 30, business 120. A reminder of 30 is not shorter than the fast time.
      const long = await saveAcceptance({
        changes: [{ code: 'order-acceptance-reminder-minutes', value: '30', expectedVersion: 0 }],
      });
      expect(!long.ok && long.error).toEqual({
        code: 'validation.failed',
        fields: [{ path: 'order-acceptance-reminder-minutes', code: 'reminder-after-deadline' }],
      });
      // Shortening the fast time under the stored reminder (10) is refused on the reminder too.
      const short = await saveAcceptance({
        changes: [{ code: 'order-acceptance-fast-minutes', value: '10', expectedVersion: 0 }],
      });
      expect(!short.ok && short.error).toEqual({
        code: 'validation.failed',
        fields: [{ path: 'order-acceptance-reminder-minutes', code: 'reminder-after-deadline' }],
      });
      expect(store.written).toHaveLength(0);
      expect(spentProofs).toEqual([]);
      // 0 turns the reminder off and is always allowed; so is lowering both together.
      const off = await saveAcceptance({
        changes: [
          { code: 'order-acceptance-fast-minutes', value: '10', expectedVersion: 0 },
          { code: 'order-acceptance-reminder-minutes', value: '0', expectedVersion: 0 },
        ],
      });
      expect(off.ok).toBe(true);
    });

    it('refuses a change by anyone but an admin acting as themselves', async () => {
      const changes = [{ code: 'order-acceptance-mode', value: 'automatic', expectedVersion: 0 }];
      for (const context of [sellerCtx(), actingAs(adminCtx())]) {
        const refused = await saveAcceptance({ changes }, context);
        expect(!refused.ok && refused.error.code).toBe('access.denied');
      }
      expect(store.written).toHaveLength(0);
    });

    it('answers nothing, never a guess, when unreadable', async () => {
      // Without the public twin wired, a caller other than the system actor gets nothing.
      expect(
        await new SettingsFacadeImplementation(
          new ReadAiDescriptionWriter(gate, deps),
          new ReadCartMode(gate, deps),
          new ReadMonthlyRevenueTarget(gate, deps),
          undefined,
          undefined,
          new ReadOrderAcceptance(gate, deps),
        ).orderAcceptance(adminCtx()),
      ).toBeNull();
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      try {
        store.failReads = true;
        expect(await facade().orderAcceptance(system())).toBeNull();
        store.failReads = false;
        // A row changed by hand to a value the definition does not allow is never passed on.
        store.rows.set(`${market.marketId}/order-acceptance-mode`, {
          code: 'order-acceptance-mode',
          value: 'off',
          version: 1,
          updatedAt: T0,
          updatedBy: ADMIN,
        });
        expect(await facade().orderAcceptance(system())).toBeNull();
        store.rows.delete(`${market.marketId}/order-acceptance-mode`);
        // Hours stored by hand that close before they open are never passed on either.
        store.rows.set(`${market.marketId}/order-acceptance-opens`, {
          code: 'order-acceptance-opens',
          value: '20:00',
          version: 1,
          updatedAt: T0,
          updatedBy: ADMIN,
        });
        expect(await facade().orderAcceptance(system())).toBeNull();
      } finally {
        warn.mockRestore();
      }
    });
  });

  describe('Agents (ADR-0045 decision 9, agents phase 2 B1)', () => {
    const saveAgents = (input: Record<string, unknown>, context = adminCtx()) =>
      new ChangeAgentsSettings(gate, deps).execute(context, input);
    const system = () => testCallContext(market, 'system', 'settings-sys-agents');
    const facade = () =>
      new SettingsFacadeImplementation(
        new ReadAiDescriptionWriter(gate, deps),
        new ReadCartMode(gate, deps),
        new ReadMonthlyRevenueTarget(gate, deps),
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        new ReadAgentsSettings(gate, deps),
        new ReadAgentsSettingsSystem(gate, deps),
      );
    const DEFAULTS = {
      enabled: false,
      payoutAutomatic: false,
      payoutManual: false,
      defaultRateBps: 1000,
      maxRateBps: 3000,
      codeTtlHours: 72,
      codeMaxTtlHours: 168,
      referralBackdateDays: 30,
      statementCloseDay: 1,
      statementMinAmount: 2000,
      negativeBalanceAlertMonths: 3,
      payoutDay: 10,
      conversationWritesPerHour: 30,
    };

    it('shows the module off and the launch values with version 0 before any change', async () => {
      const view = await new ViewAgentsSettings(gate, deps).execute(adminCtx(), {});
      expect(
        view.ok && view.value.map(({ code, value, version }) => [code, value, version]),
      ).toEqual([
        ['agents-enabled', 'off', 0],
        ['agents-payout-automatic', 'off', 0],
        ['agents-payout-manual', 'off', 0],
        ['agents-default-rate-bps', '1000', 0],
        ['agents-max-rate-bps', '3000', 0],
        ['agents-code-ttl-hours', '72', 0],
        ['agents-code-max-ttl-hours', '168', 0],
        ['agents-referral-backdate-days', '30', 0],
        ['agents-statement-close-day', '1', 0],
        ['agents-statement-min-amount', '2000', 0],
        ['agents-negative-balance-alert-months', '3', 0],
        ['agents-payout-day', '10', 0],
        ['agents-conversation-writes-per-hour', '30', 0],
      ]);
    });

    it('hands the same defaults to every caller, the system actor through its twin', async () => {
      for (const context of [anonymous, sellerCtx(), adminCtx(), system()]) {
        expect(await facade().agentsSettings(context)).toEqual(DEFAULTS);
      }
      expect(ReadAgentsSettings.access.rule).toEqual({ kind: 'anonymous' });
      expect(ReadAgentsSettingsSystem.access.rule).toEqual({ kind: 'system' });
    });

    it('answers every safe value when the store cannot be read: module and payouts off', async () => {
      await saveAgents({
        changes: [
          { code: 'agents-enabled', value: 'on', expectedVersion: 0 },
          { code: 'agents-payout-manual', value: 'on', expectedVersion: 0 },
        ],
      });
      store.failReads = true;
      expect(await facade().agentsSettings(adminCtx())).toEqual(AGENTS_SAFE_SETTINGS);
      expect(AGENTS_SAFE_SETTINGS).toEqual({
        enabled: false,
        payoutAutomatic: false,
        payoutManual: false,
        defaultRateBps: 0,
        maxRateBps: 0,
        codeTtlHours: 24,
        codeMaxTtlHours: 24,
        referralBackdateDays: 0,
        statementCloseDay: 1,
        statementMinAmount: 100000,
        negativeBalanceAlertMonths: 1,
        payoutDay: 28,
        conversationWritesPerHour: 10,
      });
    });

    it('answers the safe values when the read itself throws', async () => {
      const throwing = new SettingsFacadeImplementation(
        new ReadAiDescriptionWriter(gate, deps),
        new ReadCartMode(gate, deps),
        new ReadMonthlyRevenueTarget(gate, deps),
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        {
          execute: () => Promise.reject(new Error('boom')),
        } as unknown as ReadAgentsSettings,
      );
      expect(await throwing.agentsSettings(adminCtx())).toEqual(AGENTS_SAFE_SETTINGS);
    });

    it('saves a page with a fresh two-step code under the page lock, audited per setting', async () => {
      const saved = await saveAgents({
        changes: [
          { code: 'agents-enabled', value: 'on', expectedVersion: 0 },
          { code: 'agents-default-rate-bps', value: 1500, expectedVersion: 0 },
          { code: 'agents-code-ttl-hours', value: '48', expectedVersion: 0 },
          { code: 'agents-statement-min-amount', value: '0', expectedVersion: 0 },
        ],
      });
      expect(saved.ok && saved.value.map(({ code, value }) => [code, value])).toEqual([
        ['agents-enabled', 'on'],
        ['agents-default-rate-bps', '1500'],
        ['agents-code-ttl-hours', '48'],
        ['agents-statement-min-amount', '0'],
      ]);
      expect(spentProofs).toEqual(['settings.agents.change']);
      expect(store.locked).toEqual([`${market.marketId}/agents`]);
      expect(
        audit.entries.map(({ action, targetId, before, after }) => [
          action,
          targetId,
          before,
          after,
        ]),
      ).toEqual([
        [
          'settings.market-setting.changed',
          'agents-enabled',
          { value: 'off' },
          { value: 'on', version: 1 },
        ],
        [
          'settings.market-setting.number-changed',
          'agents-default-rate-bps',
          { value: 1000 },
          { value: 1500, version: 1 },
        ],
        [
          'settings.market-setting.number-changed',
          'agents-code-ttl-hours',
          { value: 72 },
          { value: 48, version: 1 },
        ],
        [
          'settings.market-setting.number-changed',
          'agents-statement-min-amount',
          { value: 2000 },
          { value: 0, version: 1 },
        ],
      ]);
      expect(await facade().agentsSettings(system())).toEqual({
        ...DEFAULTS,
        enabled: true,
        defaultRateBps: 1500,
        codeTtlHours: 48,
        statementMinAmount: 0,
      });
    });

    it('saves nothing without a fresh two-step code, even switching the module off', async () => {
      proofLeft = false;
      expect(
        await saveAgents({
          changes: [{ code: 'agents-enabled', value: 'off', expectedVersion: 0 }],
        }),
      ).toEqual({
        ok: false,
        error: { code: 'second-factor.required', actionKey: 'settings.agents.change' },
      });
      expect(store.written).toHaveLength(0);
    });

    it.each([
      [
        'a default rate above the maximum',
        [{ code: 'agents-default-rate-bps', value: '3001' }],
        'agents-default-rate-bps',
      ],
      [
        'a maximum below the default',
        [{ code: 'agents-max-rate-bps', value: '999' }],
        'agents-max-rate-bps',
      ],
      [
        'a code lifetime above the longest',
        [{ code: 'agents-code-max-ttl-hours', value: '71' }],
        'agents-code-max-ttl-hours',
      ],
    ])(
      'refuses %s against the stored other value, before any proof is spent',
      async (_name, changes, path) => {
        const refused = await saveAgents({
          changes: changes.map((change) => ({ ...change, expectedVersion: 0 })),
        });
        expect(refused).toEqual({
          ok: false,
          error: { code: 'validation.failed', fields: [{ path, code: 'default-within-maximum' }] },
        });
        expect(store.written).toHaveLength(0);
        expect(spentProofs).toEqual([]);
      },
    );

    it('lowers both the maximum and the default in one save', async () => {
      const saved = await saveAgents({
        changes: [
          { code: 'agents-max-rate-bps', value: '500', expectedVersion: 0 },
          { code: 'agents-default-rate-bps', value: '500', expectedVersion: 0 },
        ],
      });
      expect(saved.ok).toBe(true);
    });

    it.each([
      ['a switch outside on and off', { code: 'agents-enabled', value: 'yes' }],
      ['a rate above 100 %', { code: 'agents-max-rate-bps', value: '10001' }],
      ['a negative rate', { code: 'agents-default-rate-bps', value: '-1' }],
      ['a code lifetime of 0 hours', { code: 'agents-code-ttl-hours', value: '0' }],
      ['a code lifetime above a week', { code: 'agents-code-max-ttl-hours', value: '169' }],
      ['a backdate above 90 days', { code: 'agents-referral-backdate-days', value: '91' }],
      ['a closing day 29', { code: 'agents-statement-close-day', value: '29' }],
      ['a payout day 0', { code: 'agents-payout-day', value: '0' }],
      ['a minimum above 100000', { code: 'agents-statement-min-amount', value: '100001' }],
      ['an alert after 13 months', { code: 'agents-negative-balance-alert-months', value: '13' }],
      ['301 messages an hour', { code: 'agents-conversation-writes-per-hour', value: '301' }],
      ['a setting of another page', { code: 'list-paging', value: 'prev-next' }],
    ])('refuses %s and saves nothing', async (_name, change) => {
      const refused = await saveAgents({ changes: [{ ...change, expectedVersion: 0 }] });
      expect(!refused.ok && refused.error.code).toBe('validation.failed');
      expect(store.written).toHaveLength(0);
      expect(spentProofs).toEqual([]);
    });

    it('refuses acting-as and a seller, and writes nothing', async () => {
      for (const context of [actingAs(adminCtx()), sellerCtx()]) {
        const refused = await saveAgents(
          { changes: [{ code: 'agents-enabled', value: 'on', expectedVersion: 0 }] },
          context,
        );
        expect(!refused.ok && refused.error.code).toBe('access.denied');
      }
      expect(store.written).toHaveLength(0);
      expect(spentProofs).toEqual([]);
    });

    it('never loosens by a review revert; tightening and the neutral days go ahead', async () => {
      const reviewRevert = (subjectRef: string, before: string, after: string) =>
        new SettingsReverter(deps).revert(adminCtx(), {
          requestId: id<'SystemRequest'>(0x5e6),
          subjectRef,
          before: { value: before },
          after: { value: after },
        });
      await saveAgents({
        changes: [
          { code: 'agents-enabled', value: 'on', expectedVersion: 0 },
          { code: 'agents-payout-manual', value: 'on', expectedVersion: 0 },
          { code: 'agents-max-rate-bps', value: '2000', expectedVersion: 0 },
          { code: 'agents-statement-min-amount', value: '5000', expectedVersion: 0 },
          { code: 'agents-payout-day', value: '12', expectedVersion: 0 },
        ],
      });
      // Restoring the looser side: a switch back on, a higher maximum, a lower minimum.
      await saveAgents({ changes: [{ code: 'agents-enabled', value: 'off', expectedVersion: 1 }] });
      expect(await reviewRevert('agents-enabled', 'on', 'off')).toBe('not-permitted');
      expect(await reviewRevert('agents-max-rate-bps', '3000', '2000')).toBe('not-permitted');
      expect(await reviewRevert('agents-statement-min-amount', '2000', '5000')).toBe(
        'not-permitted',
      );
      // Restoring the tighter side, and a neutral day, are reverted.
      expect(await reviewRevert('agents-payout-manual', 'off', 'on')).toBe('reverted');
      expect(await reviewRevert('agents-payout-day', '10', '12')).toBe('reverted');
      const read = await facade().agentsSettings(adminCtx());
      expect([
        read.enabled,
        read.payoutManual,
        read.maxRateBps,
        read.statementMinAmount,
        read.payoutDay,
      ]).toEqual([false, false, 2000, 5000, 10]);
    });

    it.each([
      ['agents-enabled', 'off', 'on', true],
      ['agents-payout-automatic', 'off', 'on', true],
      ['agents-payout-manual', 'on', 'off', false],
      ['agents-default-rate-bps', '1000', '1001', true],
      ['agents-max-rate-bps', '3000', '2999', false],
      ['agents-code-ttl-hours', '24', '72', true],
      ['agents-code-max-ttl-hours', '168', '24', false],
      ['agents-referral-backdate-days', '0', '30', true],
      ['agents-negative-balance-alert-months', '3', '4', true],
      ['agents-conversation-writes-per-hour', '30', '31', true],
      ['agents-statement-min-amount', '2000', '1999', true],
      ['agents-statement-min-amount', '2000', '2001', false],
      ['agents-statement-close-day', '1', '28', false],
      ['agents-payout-day', '10', '28', false],
      ['list-paging', 'prev-next', 'pages', false],
    ])('%s from %s to %s loosens: %s', (code, current, restore, looser) => {
      expect(loosensAgents(code, current, restore)).toBe(looser);
    });

    it('declares protected keys on the view, the change and the two-step action', () => {
      expect(ViewAgentsSettings.access.rule).toEqual({
        kind: 'permissions',
        allOf: ['settings.agents.view'],
      });
      expect(ChangeAgentsSettings.access.rule).toEqual({
        kind: 'permissions',
        allOf: ['settings.agents.manage'],
      });
      expect(SETTINGS_AGENTS_VIEW.protected).toBe(true);
      expect(SETTINGS_AGENTS_MANAGE.protected).toBe(true);
    });
  });

  describe('Social media (footer pages, phase 4)', () => {
    const saveSocial = (input: Record<string, unknown>, context = adminCtx()) =>
      new ChangeSocialMediaSettings(gate, deps).execute(context, input);
    const footer = () => new ReadPublicFooterDetails(gate, deps).execute(anonymous, {});
    // A published example ABN with valid check digits.
    const ABN = '51824753556';

    it('shows every network off with no link and no ABN, version 0, before any change', async () => {
      const view = await new ViewSocialMediaSettings(gate, deps).execute(adminCtx(), {});
      expect(view.ok && view.value).toHaveLength(18);
      expect(view.ok && view.value.some((row) => row.code === 'company-abn')).toBe(false);
      expect(view.ok && view.value.every((row) => row.version === 0)).toBe(true);
      expect(view.ok && view.value.find((row) => row.code === 'social-x-enabled')?.value).toBe(
        'off',
      );
      expect(view.ok && view.value.find((row) => row.code === 'social-x-url')?.value).toBe('none');
      expect(await footer()).toEqual({
        ok: true,
        value: { social: [], abn: null, legalName: null, tradingName: null, address: null },
      });
      expect(ReadPublicFooterDetails.access.rule).toEqual({ kind: 'anonymous' });
    });

    it('shows a network only when it is on AND has a link', async () => {
      const saved = await saveSocial({
        changes: [
          { code: 'social-instagram-enabled', value: 'on', expectedVersion: 0 },
          {
            code: 'social-instagram-url',
            value: 'https://www.instagram.com/mondapac',
            expectedVersion: 0,
          },
          // On without a link: hidden.
          { code: 'social-facebook-enabled', value: 'on', expectedVersion: 0 },
          // A link while off: hidden.
          {
            code: 'social-tiktok-url',
            value: 'https://www.tiktok.com/@mondapac',
            expectedVersion: 0,
          },
        ],
      });
      expect(saved.ok).toBe(true);
      expect(
        (
          await new ChangeBusinessDetails(gate, deps).execute(adminCtx(), {
            changes: [{ code: 'company-abn', value: ABN, expectedVersion: 0 }],
          })
        ).ok,
      ).toBe(true);
      expect(await footer()).toEqual({
        ok: true,
        value: {
          social: [{ network: 'instagram', url: 'https://www.instagram.com/mondapac' }],
          abn: ABN,
          legalName: null,
          tradingName: null,
          address: null,
        },
      });
      // Audited as set or not set, never as the text.
      expect(
        audit.entries.map(({ action, targetId, before, after }) => [
          action,
          targetId,
          before,
          after,
        ]),
      ).toEqual([
        [
          'settings.market-setting.changed',
          'social-instagram-enabled',
          { value: 'off' },
          { value: 'on', version: 1 },
        ],
        [
          'settings.market-text-setting.changed',
          'social-instagram-url',
          { set: false },
          { set: true, version: 1 },
        ],
        [
          'settings.market-setting.changed',
          'social-facebook-enabled',
          { value: 'off' },
          { value: 'on', version: 1 },
        ],
        [
          'settings.market-text-setting.changed',
          'social-tiktok-url',
          { set: false },
          { set: true, version: 1 },
        ],
        [
          'settings.market-text-setting.changed',
          'company-abn',
          { set: false },
          { set: true, version: 1 },
        ],
      ]);
      expect(JSON.stringify(audit.entries)).not.toContain('instagram.com');
    });

    it('clears a link with none and hides the network again', async () => {
      await saveSocial({
        changes: [
          { code: 'social-youtube-enabled', value: 'on', expectedVersion: 0 },
          { code: 'social-youtube-url', value: 'https://youtu.be/abc', expectedVersion: 0 },
        ],
      });
      const cleared = await saveSocial({
        changes: [{ code: 'social-youtube-url', value: 'none', expectedVersion: 1 }],
      });
      expect(cleared.ok).toBe(true);
      expect(await footer()).toEqual({
        ok: true,
        value: { social: [], abn: null, legalName: null, tradingName: null, address: null },
      });
    });

    it.each([
      ['http instead of https', 'social-instagram-url', 'http://www.instagram.com/mondapac'],
      ['another network host', 'social-instagram-url', 'https://www.facebook.com/mondapac'],
      ['a look-alike host', 'social-instagram-url', 'https://instagram.com.evil.example/mondapac'],
      ['a user name in the link', 'social-instagram-url', 'https://instagram.com@evil.example/'],
      ['a suffix host', 'social-instagram-url', 'https://notinstagram.com/mondapac'],
      ['white space', 'social-instagram-url', 'https://instagram.com/a b'],
      ['markup', 'social-instagram-url', 'https://instagram.com/<script>'],
      ['a port', 'social-instagram-url', 'https://instagram.com:8443/mondapac'],
      [
        'a link over 300 characters',
        'social-instagram-url',
        `https://instagram.com/${'a'.repeat(300)}`,
      ],
      ['an empty text', 'social-instagram-url', ''],
      ['the ABN, now on Business details', 'company-abn', '51824753556'],
      ['a switch that is not on or off', 'social-instagram-enabled', 'yes'],
    ])('refuses %s', async (_name, code, value) => {
      const result = await saveSocial({ changes: [{ code, value, expectedVersion: 0 }] });
      expect(result).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
      expect(store.written).toHaveLength(0);
    });

    it.each([
      ['instagram', 'https://www.instagram.com/mondapac'],
      ['facebook', 'https://fb.com/mondapac'],
      ['tiktok', 'https://www.tiktok.com/@mondapac'],
      ['youtube', 'https://www.youtube.com/@mondapac'],
      ['x', 'https://x.com/mondapac'],
      ['linkedin', 'https://www.linkedin.com/company/mondapac'],
      ['pinterest', 'https://au.pinterest.com/mondapac/'],
      ['whatsapp', 'https://wa.me/61400000000'],
      ['telegram', 'https://t.me/mondapac'],
    ])('accepts a %s link', async (network, url) => {
      const result = await saveSocial({
        changes: [{ code: `social-${network}-url`, value: url, expectedVersion: 0 }],
      });
      expect(result.ok).toBe(true);
    });

    it('refuses a stale version and a code of another page', async () => {
      await saveSocial({
        changes: [{ code: 'social-x-enabled', value: 'on', expectedVersion: 0 }],
      });
      expect(
        await saveSocial({
          changes: [{ code: 'social-x-enabled', value: 'off', expectedVersion: 0 }],
        }),
      ).toMatchObject({ ok: false, error: { code: 'settings.conflict' } });
      expect(
        await saveSocial({
          changes: [{ code: 'cart-mode', value: 'single-store', expectedVersion: 0 }],
        }),
      ).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    });

    it('refuses an acting-as session and a seller', async () => {
      const changes = [{ code: 'social-x-enabled', value: 'on', expectedVersion: 0 }];
      expect(await saveSocial({ changes }, actingAs(adminCtx()))).toMatchObject({ ok: false });
      expect(await saveSocial({ changes }, sellerCtx())).toMatchObject({ ok: false });
      expect(store.written).toHaveLength(0);
    });

    it('answers no links and no ABN when the store cannot be read', async () => {
      await saveSocial({
        changes: [
          { code: 'social-x-enabled', value: 'on', expectedVersion: 0 },
          { code: 'social-x-url', value: 'https://x.com/mondapac', expectedVersion: 0 },
        ],
      });
      store.failReads = true;
      expect(await footer()).toEqual({
        ok: true,
        value: { social: [], abn: null, legalName: null, tradingName: null, address: null },
      });
    });
  });

  describe('Seller sign-up (seller sign-up journey PR 0.4)', () => {
    // Open from the Market's config in ZZ, closed in AU.
    const startDays = code === 'ZZ' ? 3 : 2;
    const defaults = sellerSignUpPageOf(
      (m) => m.marketId === 'ZZ',
      () => startDays,
      () => false,
    );
    const followed: string[] = [];
    const follow = (m: { readonly marketId: string }) => {
      followed.push(m.marketId);
      return Promise.resolve();
    };
    beforeEach(() => void (followed.length = 0));
    const start = code === 'ZZ' ? 'on' : 'off';
    const other = code === 'ZZ' ? 'off' : 'on';
    const view = async () => {
      const read = await new ViewSellerSignUpSetting(gate, deps, defaults).execute(adminCtx(), {});
      return read.ok ? read.value.map((row) => [row.code, row.value, row.version]) : [];
    };
    const switchRow = async () => (await view()).filter(([name]) => name === 'seller-sign-up');
    const save = (value: string, expectedVersion: number, context = adminCtx()) =>
      new ChangeSellerSignUpSetting(gate, deps, defaults, follow).execute(context, {
        changes: [{ code: 'seller-sign-up', value, expectedVersion }],
        note: 'We are ready',
      });

    it('starts from the config, then keeps the change with one audit row and one proof', async () => {
      expect(await switchRow()).toEqual([['seller-sign-up', start, 0]]);

      expect((await save(other, 0)).ok).toBe(true);

      expect(await switchRow()).toEqual([['seller-sign-up', other, 1]]);
      expect(spentProofs).toEqual(['settings.seller-sign-up.change']);
      expect(audit.entries).toHaveLength(1);
      expect(audit.entries[0]).toMatchObject({
        action: 'settings.market-setting.changed',
        targetId: 'seller-sign-up',
        before: { value: start },
        after: { value: other, version: 1 },
      });
    });

    it('saves nothing without a fresh proof, from a stale version, another value or another code', async () => {
      expect(await save(other, 4)).toMatchObject({ error: { code: 'settings.conflict' } });
      expect(await save('maybe', 0)).toMatchObject({ error: { code: 'validation.failed' } });
      expect(
        await new ChangeSellerSignUpSetting(gate, deps, defaults, follow).execute(adminCtx(), {
          changes: [{ code: 'cart-mode', value: 'single-store', expectedVersion: 0 }],
        }),
      ).toMatchObject({ error: { code: 'validation.failed' } });
      proofLeft = false;
      expect(await save(other, 0)).toMatchObject({
        error: { code: 'second-factor.required', actionKey: 'settings.seller-sign-up.change' },
      });
      expect(store.rows.size).toBe(0);
      expect(audit.entries).toEqual([]);
    });

    it('is never opened by a rejected or withdrawn change; closing it goes ahead', async () => {
      const revert = (before: string, after: string) =>
        new SettingsReverter(deps).revert(adminCtx(), {
          requestId: id<'SystemRequest'>(1),
          subjectRef: 'seller-sign-up',
          before: { value: before },
          after: { value: after },
        });
      expect((await save(other, 0)).ok).toBe(true);
      if (other === 'on') expect((await save('off', 1)).ok).toBe(true);
      expect(await revert('on', 'off')).toBe('not-permitted');
      expect(await switchRow()).toMatchObject([['seller-sign-up', 'off', expect.any(Number)]]);
      const { version } = store.rows.get(`${code}/seller-sign-up`)!;
      expect((await save('on', version)).ok).toBe(true);
      expect(await revert('off', 'on')).toBe('reverted');
      expect(await switchRow()).toEqual([['seller-sign-up', 'off', version + 2]]);
    });

    it('shows a stored value it does not know as closed, and saves over it', async () => {
      store.rows.set(`${code}/seller-sign-up`, {
        code: 'seller-sign-up',
        value: 'yes',
        version: 3,
        updatedAt: T0,
        updatedBy: ADMIN,
      });
      expect(await switchRow()).toEqual([['seller-sign-up', 'off', 3]]);
      expect((await save('off', 3)).ok).toBe(true);
      expect(store.rows.get(`${code}/seller-sign-up`)!.value).toBe('off');
      expect(audit.entries[0]).toMatchObject({ before: { value: 'off' }, after: { value: 'off' } });
    });

    describe('asking the business register by itself (Connections PR 2)', () => {
      const CODE = 'seller-register-lookup';
      const change = (value: string, expectedVersion: number, page = defaults) =>
        new ChangeSellerSignUpSetting(gate, deps, page, follow).execute(adminCtx(), {
          changes: [{ code: CODE, value, expectedVersion }],
          note: 'The key is registered',
        });

      it('starts off, and a change counts at once on this server', async () => {
        expect(await view()).toContainEqual([CODE, 'off', 0]);
        expect((await change('on', 0)).ok).toBe(true);
        expect(await view()).toContainEqual([CODE, 'on', 1]);
        expect(spentProofs).toEqual(['settings.seller-sign-up.change']);
        expect(audit.entries).toMatchObject([
          { targetId: CODE, before: { value: 'off' }, after: { value: 'on', version: 1 } },
        ]);
        expect(followed).toEqual([code]);
        expect(await change('off', 0)).toMatchObject({ error: { code: 'settings.conflict' } });
        expect(followed).toEqual([code]);
      });

      it('is never switched on by a withdrawn change; switching it off goes ahead', async () => {
        const revert = (before: string, after: string) =>
          new SettingsReverter(deps).revert(adminCtx(), {
            requestId: id<'SystemRequest'>(1),
            subjectRef: CODE,
            before: { value: before },
            after: { value: after },
          });
        await change('on', 0);
        await change('off', 1);
        expect(await revert('on', 'off')).toBe('not-permitted');
        await change('on', 2);
        expect(await revert('off', 'on')).toBe('reverted');
        expect(await view()).toContainEqual([CODE, 'off', 4]);
      });

      it('is not on the page of a Market with no register, and cannot be changed there', async () => {
        const none = sellerSignUpPageOf(
          () => true,
          () => startDays,
          () => null,
        );
        const read = await new ViewSellerSignUpSetting(gate, deps, none).execute(adminCtx(), {});
        expect(read.ok && read.value.map((row) => row.code)).not.toContain(CODE);
        expect(await change('on', 0, none)).toMatchObject({ error: { code: 'validation.failed' } });
        expect(store.rows.size).toBe(0);
      });
    });

    describe('reminding sellers by itself (seller sign-up journey PR 4.1)', () => {
      const CODE = 'seller-application-reminders';
      const change = (value: string, expectedVersion: number) =>
        new ChangeSellerSignUpSetting(gate, deps, defaults, follow).execute(adminCtx(), {
          changes: [{ code: CODE, value, expectedVersion }],
          note: 'The mails are ready',
        });
      const read = (actor: 'system' | 'anonymous' = 'system') =>
        new ReadSellerRemindersSystem(gate, deps).execute(testCallContext(market, actor), {});

      it('starts off, and the job sees a change', async () => {
        expect(await view()).toContainEqual([CODE, 'off', 0]);
        expect(await read()).toEqual(ok(false));
        expect((await change('on', 0)).ok).toBe(true);
        expect(await read()).toEqual(ok(true));
        expect(spentProofs).toEqual(['settings.seller-sign-up.change']);
        expect(audit.entries).toMatchObject([
          { targetId: CODE, before: { value: 'off' }, after: { value: 'on', version: 1 } },
        ]);
      });

      it('is never switched on by a withdrawn change; switching it off goes ahead', async () => {
        const revert = (before: string, after: string) =>
          new SettingsReverter(deps).revert(adminCtx(), {
            requestId: id<'SystemRequest'>(1),
            subjectRef: CODE,
            before: { value: before },
            after: { value: after },
          });
        await change('on', 0);
        await change('off', 1);
        expect(await revert('on', 'off')).toBe('not-permitted');
        await change('on', 2);
        expect(await revert('off', 'on')).toBe('reverted');
        expect(await read()).toEqual(ok(false));
      });

      it('is for the system actor only, and never guesses', async () => {
        expect(await read('anonymous')).toMatchObject({ error: { code: 'access.denied' } });
        store.rows.set(`${code}/${CODE}`, {
          code: CODE,
          value: 'yes',
          version: 1,
          updatedAt: T0,
          updatedBy: ADMIN,
        });
        expect(await read()).toMatchObject({ error: { code: 'settings.unavailable' } });
      });
    });

    describe('the days to answer an application (ADR-0071 decision 5)', () => {
      const CODE = 'seller-application-answer-days';
      const saveDays = (value: string, expectedVersion: number) =>
        new ChangeSellerSignUpSetting(gate, deps, defaults, follow).execute(adminCtx(), {
          changes: [{ code: CODE, value, expectedVersion }],
          note: 'We are more people now',
        });
      const read = (atStart: number | undefined) =>
        new ReadSellerAnswerDays(gate, deps, () => atStart).execute(
          testCallContext(market, 'anonymous'),
          {},
        );

      it('start from the config, then are what the admin saved, audited as a number', async () => {
        expect(await view()).toContainEqual([CODE, String(startDays), 0]);
        expect(await read(startDays)).toEqual({ ok: true, value: startDays });

        expect((await saveDays('5', 0)).ok).toBe(true);

        expect(await view()).toContainEqual([CODE, '5', 1]);
        expect(await read(startDays)).toEqual({ ok: true, value: 5 });
        expect(spentProofs).toEqual(['settings.seller-sign-up.change']);
        expect(audit.entries).toMatchObject([
          {
            action: 'settings.market-setting.number-changed',
            targetId: CODE,
            before: { value: startDays },
            after: { value: 5, version: 1 },
          },
        ]);
      });

      it.each(['0', '11', '1.5', 'two'])('refuse %s', async (value) => {
        expect(await saveDays(value, 0)).toMatchObject({ error: { code: 'validation.failed' } });
        expect(store.rows.size).toBe(0);
      });

      it('are never guessed: without a config value, or for a stored value not allowed', async () => {
        const unknown = { ok: false, error: { code: 'settings.unavailable' } };
        expect(await read(undefined)).toEqual(unknown);
        store.rows.set(`${code}/${CODE}`, {
          code: CODE,
          value: '99',
          version: 3,
          updatedAt: T0,
          updatedBy: ADMIN,
        });
        expect(await read(startDays)).toEqual(unknown);
        expect(await view()).toContainEqual([CODE, '2', 3]);
      });
    });

    it('has its own view and manage keys', () => {
      expect(ViewSellerSignUpSetting.access.rule).toEqual({
        kind: 'permissions',
        allOf: ['settings.seller-sign-up.view'],
      });
      expect(ChangeSellerSignUpSetting.access.rule).toEqual({
        kind: 'permissions',
        allOf: ['settings.seller-sign-up.manage'],
      });
    });
  });

  describe('Couriers that take new orders (Connections PR 6b)', () => {
    const CODE = 'courier-zoom2u';
    const live = {
      couriersOf: () => ['mondapac-drive', 'zoom2u'],
      atStart: () => false,
    } as unknown as LiveCourierSwitches;
    const followed = jest.fn(() => Promise.resolve());
    const change = (code: string, value: string, expectedVersion: number) =>
      new ChangeCourierSwitches(gate, deps, live, followed).execute(adminCtx(), {
        changes: [{ code, value, expectedVersion }],
        note: 'The contract is signed',
      });
    beforeEach(() => followed.mockClear());

    it('start off, and a change with a two-step code counts at once on this server', async () => {
      const view = () => new ViewCourierSwitches(gate, deps, live).execute(adminCtx(), {});
      expect(await view()).toMatchObject({
        value: [
          { code: 'courier-mondapac-drive', value: 'off', version: 0 },
          { code: CODE, value: 'off', version: 0 },
        ],
      });
      expect((await change(CODE, 'on', 0)).ok).toBe(true);
      expect(spentProofs).toEqual(['settings.couriers.change']);
      expect(audit.entries).toMatchObject([
        { targetId: CODE, before: { value: 'off' }, after: { value: 'on', version: 1 } },
      ]);
      expect(followed).toHaveBeenCalledTimes(1);
      expect(await view()).toMatchObject({ value: [{ value: 'off' }, { value: 'on' }] });
    });

    it('cannot be changed for a courier the Market has no settings of', async () => {
      expect(await change('courier-auspost', 'on', 0)).toMatchObject({
        error: { code: 'validation.failed' },
      });
      expect(followed).not.toHaveBeenCalled();
    });

    it('are never switched on by a withdrawn change; switching off goes ahead', async () => {
      const revert = (before: string, after: string) =>
        new SettingsReverter(deps).revert(adminCtx(), {
          requestId: id<'SystemRequest'>(1),
          subjectRef: CODE,
          before: { value: before },
          after: { value: after },
        });
      await change(CODE, 'on', 0);
      await change(CODE, 'off', 1);
      expect(await revert('on', 'off')).toBe('not-permitted');
      await change(CODE, 'on', 2);
      expect(await revert('off', 'on')).toBe('reverted');
    });

    it('take the keys of the Connections page', () => {
      expect([ViewCourierSwitches.access.rule, ChangeCourierSwitches.access.rule]).toEqual([
        { kind: 'permissions', allOf: ['settings.connections.view'] },
        { kind: 'permissions', allOf: ['settings.connections.manage'] },
      ]);
    });
  });

  describe('Business details (footer management, phase 4)', () => {
    const saveBusiness = (input: Record<string, unknown>, context = adminCtx()) =>
      new ChangeBusinessDetails(gate, deps).execute(context, input);
    const ABN = '51824753556';

    it('shows every field as none at version 0 before any change, in the page order', async () => {
      const view = await new ViewBusinessDetails(gate, deps).execute(adminCtx(), {});
      expect(view.ok && view.value.map((row) => [row.code, row.value, row.version])).toEqual([
        ['business-legal-name', 'none', 0],
        ['business-trading-name', 'none', 0],
        ['company-abn', 'none', 0],
        ['business-address-street', 'none', 0],
        ['business-address-city', 'none', 0],
        ['business-address-state', 'none', 0],
        ['business-address-postcode', 'none', 0],
        ['business-address-country', 'none', 0],
      ]);
    });

    it('saves every field together and audits each as set, never the text', async () => {
      const saved = await saveBusiness({
        changes: [
          { code: 'business-legal-name', value: 'MONDA PAC PTY LTD', expectedVersion: 0 },
          { code: 'business-trading-name', value: 'Mondapac', expectedVersion: 0 },
          { code: 'company-abn', value: ABN, expectedVersion: 0 },
          { code: 'business-address-street', value: 'U 10 80 Example Esp', expectedVersion: 0 },
          { code: 'business-address-city', value: 'Clontarf', expectedVersion: 0 },
          { code: 'business-address-state', value: 'QLD', expectedVersion: 0 },
          { code: 'business-address-postcode', value: '4019', expectedVersion: 0 },
          { code: 'business-address-country', value: 'AU', expectedVersion: 0 },
        ],
      });
      expect(saved.ok).toBe(true);
      expect(spentProofs).toEqual(['settings.business-details.change']);
      expect(
        audit.entries.map(({ action, targetId, before, after }) => [
          action,
          targetId,
          before,
          after,
        ]),
      ).toEqual(
        [
          'business-legal-name',
          'business-trading-name',
          'company-abn',
          'business-address-street',
          'business-address-city',
          'business-address-state',
          'business-address-postcode',
          'business-address-country',
        ].map((code) => [
          'settings.market-text-setting.changed',
          code,
          { set: false },
          { set: true, version: 1 },
        ]),
      );
      const text = JSON.stringify(audit.entries);
      expect(text).not.toContain('MONDA PAC');
      expect(text).not.toContain('Clontarf');
      // The buyer site reads them all from the public footer answer.
      expect(await new ReadPublicFooterDetails(gate, deps).execute(anonymous, {})).toEqual({
        ok: true,
        value: {
          social: [],
          abn: ABN,
          legalName: 'MONDA PAC PTY LTD',
          tradingName: 'Mondapac',
          address: {
            street: 'U 10 80 Example Esp',
            city: 'Clontarf',
            state: 'QLD',
            postcode: '4019',
            country: 'AU',
          },
        },
      });
    });

    it('gives the public read no address until all five parts are set', async () => {
      await saveBusiness({
        changes: [
          { code: 'business-legal-name', value: 'MONDA PAC PTY LTD', expectedVersion: 0 },
          { code: 'business-address-street', value: '1 Example St', expectedVersion: 0 },
          { code: 'business-address-city', value: 'Clontarf', expectedVersion: 0 },
        ],
      });
      expect(await new ReadPublicFooterDetails(gate, deps).execute(anonymous, {})).toMatchObject({
        ok: true,
        value: { legalName: 'MONDA PAC PTY LTD', address: null },
      });
    });

    it('gives the mail frame nothing until a legal name is set, then the names, number and address', async () => {
      const mail = () => new SettingsMailCompanyDetails(deps).read(adminCtx().market);
      await saveBusiness({ changes: [{ code: 'company-abn', value: ABN, expectedVersion: 0 }] });
      expect(await mail()).toBeNull();
      await saveBusiness({
        changes: [
          { code: 'business-legal-name', value: 'MONDA PAC PTY LTD', expectedVersion: 0 },
          { code: 'business-address-street', value: '1 Example St', expectedVersion: 0 },
        ],
      });
      expect(await mail()).toEqual({
        legalName: 'MONDA PAC PTY LTD',
        businessNumber: ABN,
        address: null,
      });
      await saveBusiness({
        changes: [
          { code: 'business-address-city', value: 'Clontarf', expectedVersion: 0 },
          { code: 'business-address-state', value: 'QLD', expectedVersion: 0 },
          { code: 'business-address-postcode', value: '4019', expectedVersion: 0 },
          { code: 'business-address-country', value: 'AU', expectedVersion: 0 },
        ],
      });
      expect((await mail())?.address).toEqual({
        street: '1 Example St',
        city: 'Clontarf',
        state: 'QLD',
        postcode: '4019',
        country: 'AU',
      });
    });

    it('saves nothing without a fresh two-step code', async () => {
      proofLeft = false;
      const result = await saveBusiness({
        changes: [{ code: 'company-abn', value: ABN, expectedVersion: 0 }],
      });
      expect(result).toEqual({
        ok: false,
        error: { code: 'second-factor.required', actionKey: 'settings.business-details.change' },
      });
      expect(store.written).toHaveLength(0);
      expect(audit.entries).toHaveLength(0);
    });

    it('keeps Persian text with a zero-width non-joiner', async () => {
      const result = await saveBusiness({
        changes: [{ code: 'business-trading-name', value: 'موندا\u200Cپک', expectedVersion: 0 }],
      });
      expect(result.ok).toBe(true);
    });

    it('clears a field with none', async () => {
      await saveBusiness({
        changes: [{ code: 'business-legal-name', value: 'MONDA PAC PTY LTD', expectedVersion: 0 }],
      });
      const cleared = await saveBusiness({
        changes: [{ code: 'business-legal-name', value: 'none', expectedVersion: 1 }],
      });
      expect(cleared.ok).toBe(true);
      const view = await new ViewBusinessDetails(gate, deps).execute(adminCtx(), {});
      expect(view.ok && view.value[0]).toMatchObject({ value: 'none', version: 2 });
    });

    it.each([
      ['an empty legal name', 'business-legal-name', ''],
      ['a legal name over 150 characters', 'business-legal-name', 'A'.repeat(151)],
      ['a leading space', 'business-legal-name', ' MONDA PAC'],
      ['a trailing space', 'business-trading-name', 'Mondapac '],
      ['two spaces in a row', 'business-trading-name', 'Monda  pac'],
      ['a line break', 'business-address-street', '10 Example St\nUnit 2'],
      ['markup', 'business-legal-name', '<b>MONDA</b>'],
      ['a bidirectional override', 'business-legal-name', 'MONDA\u202EPAC'],
      ['a city over 60 characters', 'business-address-city', 'C'.repeat(61)],
      ['a state over 30 characters', 'business-address-state', 'S'.repeat(31)],
      ['an ABN with wrong check digits', 'company-abn', '51824753557'],
      ['an ABN with spaces', 'company-abn', '51 824 753 556'],
      ['a postcode of two digits', 'business-address-postcode', '40'],
      ['a postcode with markup', 'business-address-postcode', '40<1'],
      ['a country in lower case', 'business-address-country', 'au'],
      ['a country name', 'business-address-country', 'Australia'],
      ['a social link', 'social-x-url', 'https://x.com/mondapac'],
      ['None as a legal name', 'business-legal-name', 'None'],
      ['NONE as a postcode', 'business-address-postcode', 'NONE'],
      ['a zero-width joiner', 'business-trading-name', 'Monda\u200Dpac'],
      ['a Hangul filler that renders blank', 'business-legal-name', '\u3164'],
      ['a private-use character', 'business-legal-name', 'MONDA\uE000'],
      ['stacked combining marks', 'business-legal-name', 'MONDA\u0301\u0301\u0301'],
      ['text not in NFC', 'business-address-city', 'Caf\u0065\u0301'],
      ['a Latin word with a Cyrillic letter', 'business-legal-name', 'MONDA P\u0410C PTY LTD'],
      ['a postcode of 13 characters', 'business-address-postcode', '1234567890123'],
      ['a postcode starting with a hyphen', 'business-address-postcode', '-4019'],
      ['an unassigned country code', 'business-address-country', 'XX'],
      ['the unknown-region code', 'business-address-country', 'ZZ'],
    ])('refuses %s', async (_name, code, value) => {
      const result = await saveBusiness({ changes: [{ code, value, expectedVersion: 0 }] });
      expect(result).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
      expect(store.written).toHaveLength(0);
    });

    it.each([
      ['an Iranian postcode with a hyphen', 'business-address-postcode', '12345-67890'],
      ['a UK postcode', 'business-address-postcode', 'SW1A 1AA'],
      ['New Zealand', 'business-address-country', 'NZ'],
      ['a Cyrillic name in its own word', 'business-trading-name', 'Mondapac Москва'],
      ['an accented name in NFC', 'business-address-city', 'Caf\u00E9'],
    ])('accepts %s', async (_name, code, value) => {
      const result = await saveBusiness({ changes: [{ code, value, expectedVersion: 0 }] });
      expect(result.ok).toBe(true);
    });

    it('accepts a 150-character legal name counted in characters, not code units', async () => {
      const result = await saveBusiness({
        changes: [{ code: 'business-legal-name', value: 'ش'.repeat(150), expectedVersion: 0 }],
      });
      expect(result.ok).toBe(true);
    });

    it('refuses a stale version, an acting-as session and a seller', async () => {
      const changes = [{ code: 'business-address-state', value: 'QLD', expectedVersion: 0 }];
      expect((await saveBusiness({ changes })).ok).toBe(true);
      expect(await saveBusiness({ changes })).toMatchObject({
        ok: false,
        error: { code: 'settings.conflict' },
      });
      const next = [{ code: 'business-address-state', value: 'NSW', expectedVersion: 1 }];
      expect(await saveBusiness({ changes: next }, actingAs(adminCtx()))).toMatchObject({
        ok: false,
      });
      expect(await saveBusiness({ changes: next }, sellerCtx())).toMatchObject({ ok: false });
    });

    it('declares protected keys on the view and the change', () => {
      expect(ViewBusinessDetails.access.rule).toEqual({
        kind: 'permissions',
        allOf: ['settings.business-details.view'],
      });
      expect(ChangeBusinessDetails.access.rule).toEqual({
        kind: 'permissions',
        allOf: ['settings.business-details.manage'],
      });
      expect(SETTINGS_BUSINESS_DETAILS_VIEW.protected).toBe(true);
      expect(SETTINGS_BUSINESS_DETAILS_MANAGE.protected).toBe(true);
    });
  });

  describe('Storefront product listings (lazy load, phase 1)', () => {
    const saveListing = (input: Record<string, unknown>, context = adminCtx()) =>
      new ChangeStorefrontListingSettings(gate, deps).execute(context, input);
    const listing = () => new ReadPublicStorefrontListing(gate, deps).execute(anonymous, {});

    it('shows the defaults at version 0 and the public read answers them', async () => {
      const view = await new ViewStorefrontListingSettings(gate, deps).execute(adminCtx(), {});
      expect(view.ok && view.value.map((row) => [row.code, row.value, row.version])).toEqual([
        ['storefront-listing-style', 'auto', 0],
        ['storefront-listing-page-size', '24', 0],
        ['storefront-listing-auto-loads', '3', 0],
        ['storefront-listing-max-products', '240', 0],
      ]);
      expect(await listing()).toEqual({
        ok: true,
        value: { style: 'auto', pageSize: 24, autoLoads: 3, maxProducts: 240 },
      });
      expect(ReadPublicStorefrontListing.access.rule).toEqual({ kind: 'anonymous' });
    });

    it('saves the four settings together, audits each and the site reads them', async () => {
      const saved = await saveListing({
        changes: [
          { code: 'storefront-listing-style', value: 'load-more', expectedVersion: 0 },
          { code: 'storefront-listing-page-size', value: '48', expectedVersion: 0 },
          { code: 'storefront-listing-auto-loads', value: 0, expectedVersion: 0 },
          { code: 'storefront-listing-max-products', value: '96', expectedVersion: 0 },
        ],
      });
      expect(saved.ok).toBe(true);
      expect(await listing()).toEqual({
        ok: true,
        value: { style: 'load-more', pageSize: 48, autoLoads: 0, maxProducts: 96 },
      });
      expect(audit.entries.map(({ action, targetId }) => [action, targetId])).toEqual([
        ['settings.market-setting.changed', 'storefront-listing-style'],
        ['settings.market-setting.number-changed', 'storefront-listing-page-size'],
        ['settings.market-setting.number-changed', 'storefront-listing-auto-loads'],
        ['settings.market-setting.number-changed', 'storefront-listing-max-products'],
      ]);
    });

    it.each([
      ['an unknown style', 'storefront-listing-style', 'infinite'],
      ['a size that is not a multiple of 12', 'storefront-listing-page-size', '25'],
      ['a size below 12', 'storefront-listing-page-size', '0'],
      ['a size above 60', 'storefront-listing-page-size', '72'],
      ['more than 10 automatic loads', 'storefront-listing-auto-loads', '11'],
      ['a negative number of automatic loads', 'storefront-listing-auto-loads', '-1'],
      ['a cap below 96', 'storefront-listing-max-products', '84'],
      ['a cap above 480', 'storefront-listing-max-products', '492'],
      ['a decimal', 'storefront-listing-page-size', '24.0'],
    ])('refuses %s', async (_name, code, value) => {
      const result = await saveListing({ changes: [{ code, value, expectedVersion: 0 }] });
      expect(result).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
      expect(store.written).toHaveLength(0);
    });

    it('refuses a stale version, a code of another page, an acting-as session and a seller', async () => {
      await saveListing({
        changes: [{ code: 'storefront-listing-style', value: 'numbered', expectedVersion: 0 }],
      });
      expect(
        await saveListing({
          changes: [{ code: 'storefront-listing-style', value: 'auto', expectedVersion: 0 }],
        }),
      ).toMatchObject({ ok: false, error: { code: 'settings.conflict' } });
      expect(
        await saveListing({
          changes: [{ code: 'cart-mode', value: 'single-store', expectedVersion: 0 }],
        }),
      ).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
      const changes = [{ code: 'storefront-listing-style', value: 'auto', expectedVersion: 1 }];
      expect(await saveListing({ changes }, actingAs(adminCtx()))).toMatchObject({ ok: false });
      expect(await saveListing({ changes }, sellerCtx())).toMatchObject({ ok: false });
    });

    it('answers the numbered pages when the store cannot be read', async () => {
      await saveListing({
        changes: [{ code: 'storefront-listing-style', value: 'load-more', expectedVersion: 0 }],
      });
      store.failReads = true;
      expect(await listing()).toEqual({
        ok: true,
        value: { style: 'numbered', pageSize: 24, autoLoads: 3, maxProducts: 240 },
      });
    });

    it('declares protected keys on the view and the change', () => {
      expect(ViewStorefrontListingSettings.access.rule).toEqual({
        kind: 'permissions',
        allOf: ['settings.storefront-listing.view'],
      });
      expect(ChangeStorefrontListingSettings.access.rule).toEqual({
        kind: 'permissions',
        allOf: ['settings.storefront-listing.manage'],
      });
      expect(SETTINGS_STOREFRONT_LISTING_VIEW.protected).toBe(true);
      expect(SETTINGS_STOREFRONT_LISTING_MANAGE.protected).toBe(true);
    });
  });

  describe('Order alerts and Admin alerts (panel sound, phase 1)', () => {
    const saveOrder = (changes: readonly unknown[], context = adminCtx()) =>
      new ChangeOrderAlertsSettings(gate, deps).execute(context, { changes });
    const saveAdmin = (changes: readonly unknown[], context = adminCtx()) =>
      new ChangeAdminAlertsSettings(gate, deps).execute(context, { changes });
    const orderAlerts = () => new ReadOrderAlerts(gate, deps).execute(sellerCtx(), {});
    const adminAlerts = (context = adminCtx()) =>
      new ReadAdminAlerts(gate, deps).execute(context, {});
    const launch = {
      tone: 'rising',
      volume: 'maximum',
      repeat: true,
      firstSeconds: 10,
      laterSeconds: 30,
      silenceMinutes: 5,
      outsideHours: false,
      sellerMayTurnOff: true,
      counterScreen: true,
      phoneNotifications: false,
    };
    const urgentAtLaunch = [
      'seller-refund-limit-reached',
      'assistant-spend-cap-reached',
      'ai-in-house-rolled-back',
      'language-turned-off',
      'page-schedule-alert',
      'push-delivery-failing',
      'wallet-books-mismatch',
      'cancels-held',
      'payout-account-reported',
      'order-credit-stuck',
      'email-code-cap',
      'system-request-overdue',
    ];

    it('rings as at launch until an admin changes it', async () => {
      const view = await new ViewOrderAlertsSettings(gate, deps).execute(adminCtx(), {});
      expect(view.ok && view.value.map((row) => row.version)).toEqual(Array(10).fill(0));
      expect(await orderAlerts()).toEqual({ ok: true, value: launch });
      expect(await adminAlerts()).toEqual({
        ok: true,
        value: { urgent: urgentAtLaunch, rings: 3 },
      });
    });

    it('saves Order alerts together, and the seller panel reads them', async () => {
      const saved = await saveOrder([
        { code: 'order-alerts-tone', value: 'bell', expectedVersion: 0 },
        { code: 'order-alerts-volume', value: 'loud', expectedVersion: 0 },
        { code: 'order-alerts-first-seconds', value: 5, expectedVersion: 0 },
        { code: 'order-alerts-seller-off', value: 'off', expectedVersion: 0 },
        { code: 'order-alerts-counter-screen', value: 'off', expectedVersion: 0 },
      ]);
      expect(saved.ok).toBe(true);
      expect(await orderAlerts()).toEqual({
        ok: true,
        value: {
          ...launch,
          tone: 'bell',
          volume: 'loud',
          firstSeconds: 5,
          sellerMayTurnOff: false,
          counterScreen: false,
        },
      });
      expect(audit.entries.map(({ action, targetId }) => [action, targetId])).toEqual([
        ['settings.market-setting.changed', 'order-alerts-tone'],
        ['settings.market-setting.changed', 'order-alerts-volume'],
        ['settings.market-setting.number-changed', 'order-alerts-first-seconds'],
        ['settings.market-setting.changed', 'order-alerts-seller-off'],
        ['settings.market-setting.changed', 'order-alerts-counter-screen'],
      ]);
    });

    it('has phone notifications off until an admin opens them, for the panel and the send', async () => {
      const system = testCallContext(sellerCtx().market, 'system');
      const forTheSend = async () => {
        const answer = await new ReadOrderAlertsSystem(gate, deps).execute(system, {});
        return answer.ok && answer.value.phoneNotifications;
      };
      expect(await forTheSend()).toBe(false);
      await saveOrder([
        { code: 'order-alerts-phone-notifications', value: 'on', expectedVersion: 0 },
      ]);
      expect(await forTheSend()).toBe(true);
      expect(await orderAlerts()).toMatchObject({ value: { phoneNotifications: true } });
      expect(ReadOrderAlertsSystem.access.rule).toEqual({ kind: 'system' });
    });

    it('saves which admin notices are urgent, and audits the kinds', async () => {
      const saved = await saveAdmin([
        {
          code: 'admin-alerts-urgent',
          value: 'page-schedule-alert,price-hold-opened',
          expectedVersion: 0,
        },
        { code: 'admin-alerts-rings', value: 1, expectedVersion: 0 },
      ]);
      expect(saved.ok).toBe(true);
      const chosen = ['page-schedule-alert', 'price-hold-opened'];
      expect(await adminAlerts()).toEqual({ ok: true, value: { urgent: chosen, rings: 1 } });
      expect(audit.entries[0]).toMatchObject({
        action: 'settings.admin-alerts-urgent.changed',
        before: { kinds: urgentAtLaunch },
        after: { kinds: chosen, version: 1 },
      });
      await saveAdmin([{ code: 'admin-alerts-urgent', value: 'none', expectedVersion: 1 }]);
      expect(await adminAlerts()).toEqual({ ok: true, value: { urgent: [], rings: 1 } });
    });

    it('fits every kind chosen together into the store', async () => {
      const all = ADMIN_ALERT_KINDS.join(',');
      expect(all.length).toBeLessThanOrEqual(1000);
      expect(
        (await saveAdmin([{ code: 'admin-alerts-urgent', value: all, expectedVersion: 0 }])).ok,
      ).toBe(true);
    });

    it.each([
      ['an unknown tone', saveOrder, 'order-alerts-tone', 'siren'],
      ['a gap below 5 seconds', saveOrder, 'order-alerts-first-seconds', '4'],
      ['a gap above 30 seconds', saveOrder, 'order-alerts-later-seconds', '31'],
      ['a silence of an hour', saveOrder, 'order-alerts-silence-minutes', '60'],
      ['an admin alerts code', saveOrder, 'admin-alerts-rings', '2'],
      ['an unknown notice kind', saveAdmin, 'admin-alerts-urgent', 'seller-order-paid'],
      ['a kind twice', saveAdmin, 'admin-alerts-urgent', 'review-held,review-held'],
      ['kinds out of order', saveAdmin, 'admin-alerts-urgent', 'review-held,review-reported'],
      ['an empty list', saveAdmin, 'admin-alerts-urgent', ''],
      ['no ring at all', saveAdmin, 'admin-alerts-rings', '0'],
    ])('refuses %s', async (_name, save, code, value) => {
      expect(await save([{ code, value, expectedVersion: 0 }])).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
      expect(store.written).toHaveLength(0);
    });

    it('refuses a stale version, an acting-as session and a seller', async () => {
      const tone = (expectedVersion: number) => [
        { code: 'order-alerts-tone', value: 'phone', expectedVersion },
      ];
      expect((await saveOrder(tone(0))).ok).toBe(true);
      expect(await saveOrder(tone(0))).toMatchObject({ error: { code: 'settings.conflict' } });
      expect((await saveOrder(tone(1), actingAs(adminCtx()))).ok).toBe(false);
      expect((await saveOrder(tone(1), sellerCtx())).ok).toBe(false);
      expect((await adminAlerts(sellerCtx())).ok).toBe(false);
    });

    it('goes on ringing as at launch when the store cannot be read', async () => {
      await saveOrder([{ code: 'order-alerts-repeat', value: 'off', expectedVersion: 0 }]);
      store.failReads = true;
      expect(await orderAlerts()).toEqual({ ok: true, value: launch });
      expect(await adminAlerts()).toEqual({
        ok: true,
        value: { urgent: urgentAtLaunch, rings: 3 },
      });
    });

    it('keeps the two pages behind their own protected keys', () => {
      const keyOf = (useCase: { readonly access: { readonly rule: unknown } }) =>
        useCase.access.rule;
      const needs = (key: string) => ({ kind: 'permissions', allOf: [key] });
      expect(keyOf(ViewOrderAlertsSettings)).toEqual(needs('settings.order-alerts.view'));
      expect(keyOf(ChangeOrderAlertsSettings)).toEqual(needs('settings.order-alerts.manage'));
      expect(keyOf(ViewAdminAlertsSettings)).toEqual(needs('settings.admin-alerts.view'));
      expect(keyOf(ChangeAdminAlertsSettings)).toEqual(needs('settings.admin-alerts.manage'));
    });
  });

  describe('Buyer sign-in (which providers the buyer site offers)', () => {
    const save = (input: Record<string, unknown>, context = adminCtx()) =>
      new ChangeSignInMethods(gate, deps).execute(context, input);
    const view = (ready: readonly string[] | null) =>
      new ViewSignInMethods(gate, {
        settings: deps,
        readiness: { ready: () => Promise.resolve(ready) },
      }).execute(adminCtx(), {});
    const read = (context = anonymous) => new ReadSignInMethods(gate, deps).execute(context, {});
    const off = { code: 'buyer-sign-in-google', value: 'off', expectedVersion: 0 };

    it('starts with Google on, Facebook off, and says whether the server is set up for each', async () => {
      const shown = await view(['google']);
      expect(shown).toMatchObject({
        ok: true,
        value: {
          settings: [
            { code: 'buyer-sign-in-google', value: 'on', version: 0 },
            { code: 'buyer-sign-in-facebook', value: 'off', version: 0 },
          ],
          methods: [
            { method: 'google', code: 'buyer-sign-in-google', ready: true },
            { method: 'facebook', code: 'buyer-sign-in-facebook', ready: false },
          ],
        },
      });
      expect(await view([])).toMatchObject({
        value: { methods: [{ ready: false }, { ready: false }] },
      });
      expect(await view(null)).toMatchObject({
        value: { methods: [{ ready: null }, { ready: null }] },
      });
      expect(await read()).toEqual({ ok: true, value: { google: true, facebook: false } });
    });

    it('switches a provider off and on with a fresh code each time, audited, live at once', async () => {
      expect((await save({ changes: [off] })).ok).toBe(true);
      expect(await read()).toEqual({ ok: true, value: { google: false, facebook: false } });
      expect((await save({ changes: [{ ...off, value: 'on', expectedVersion: 1 }] })).ok).toBe(
        true,
      );
      expect(await read()).toEqual({ ok: true, value: { google: true, facebook: false } });
      expect(spentProofs).toEqual([
        'settings.sign-in-methods.change',
        'settings.sign-in-methods.change',
      ]);
      expect(audit.entries.map(({ action, targetId }) => [action, targetId])).toEqual([
        ['settings.market-setting.changed', 'buyer-sign-in-google'],
        ['settings.market-setting.changed', 'buyer-sign-in-google'],
      ]);
    });

    it('switches Facebook on by itself', async () => {
      const on = { code: 'buyer-sign-in-facebook', value: 'on', expectedVersion: 0 };
      expect((await save({ changes: [on] })).ok).toBe(true);
      expect(await read()).toEqual({ ok: true, value: { google: true, facebook: true } });
    });

    it('saves nothing without a fresh code, for a stale version, another setting or value', async () => {
      proofLeft = false;
      expect(await save({ changes: [off] })).toEqual({
        ok: false,
        error: { code: 'second-factor.required', actionKey: 'settings.sign-in-methods.change' },
      });
      proofLeft = true;
      expect(await save({ changes: [{ ...off, expectedVersion: 4 }] })).toMatchObject({
        error: { code: 'settings.conflict' },
      });
      for (const change of [
        { ...off, value: 'maybe' },
        { ...off, code: 'food-buyer-display' },
      ]) {
        expect(await save({ changes: [change] })).toMatchObject({
          error: { code: 'validation.failed' },
        });
      }
      expect(store.written).toHaveLength(0);
    });

    it('lets a review revert switch a provider off again, never on', async () => {
      const revert = (before: string, after: string) =>
        new SettingsReverter(deps).revert(adminCtx(), {
          requestId: id<'SystemRequest'>(0x5e9),
          subjectRef: 'buyer-sign-in-google',
          before: { value: before },
          after: { value: after },
        });
      await save({ changes: [off] });
      expect(await revert('on', 'off')).toBe('not-permitted');
      expect(await read()).toMatchObject({ value: { google: false } });
      await save({ changes: [{ ...off, value: 'on', expectedVersion: 1 }] });
      expect(await revert('off', 'on')).toBe('reverted');
      expect(await read()).toMatchObject({ value: { google: false } });
    });

    it('is behind its own protected keys and read by any caller through the facade', () => {
      const needs = (key: string) => ({ kind: 'permissions', allOf: [key] });
      expect(ViewSignInMethods.access.rule).toEqual(needs('settings.sign-in-methods.view'));
      expect(ChangeSignInMethods.access.rule).toEqual(needs('settings.sign-in-methods.manage'));
      expect(ReadSignInMethods.access.rule).toEqual({ kind: 'anonymous' });
    });

    it('answers every provider off when the store cannot be read', async () => {
      const broken = {
        ...deps,
        settings: { ...deps.settings, list: () => Promise.reject(new Error('down')) },
      } as unknown as typeof deps;
      expect(await new ReadSignInMethods(gate, broken).execute(anonymous, {})).toEqual({
        ok: true,
        value: { google: false, facebook: false },
      });
    });
  });

  describe('Allergen data entry (diet and allergen plan, DA1)', () => {
    const saveFood = (input: Record<string, unknown>, context = adminCtx()) =>
      new ChangeFoodDataSettings(gate, deps).execute(context, input);
    const viewFood = (context = adminCtx()) =>
      new ViewFoodDataSettings(gate, deps).execute(context, {});
    const system = () => testCallContext(market, 'system', 'settings-sys-food');
    const facade = () =>
      new SettingsFacadeImplementation(
        new ReadAiDescriptionWriter(gate, deps),
        new ReadCartMode(gate, deps),
        new ReadMonthlyRevenueTarget(gate, deps),
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        new ReadFoodDataSettings(gate, deps),
        new ReadFoodDataSettingsSystem(gate, deps),
      );

    it('shows both methods off, the starting thresholds and 50 % coverage at version 0', async () => {
      const view = await viewFood();
      expect(
        view.ok && view.value.settings.map((row) => [row.code, row.value, row.version]),
      ).toEqual([
        ['food-buyer-display', 'off', 0],
        ['food-entry-label-photo', 'off', 0],
        ['food-entry-barcode', 'off', 0],
        ['food-low-sugar-max-g', '5', 0],
        ['food-low-salt-max-mg', '120', 0],
        ['food-low-carb-max-g', '5', 0],
        ['food-free-from-coverage-percent', '50', 0],
        ...FOOD_TEXT_CODES.map((code) => [code, 'none', 0]),
      ]);
      expect(view.ok && view.value.labelRead).toEqual({ ready: false, reason: 'method-off' });
      expect(view.ok && view.value.barcodeAvailable).toBe(false);
      expect(await facade().foodDataSettings(sellerCtx())).toEqual({
        readable: true,
        buyerDisplay: false,
        labelPhoto: false,
        labelReadReady: false,
        barcode: false,
        thresholds: { lowSugarMax: 5, lowSaltMax: 120, lowCarbMax: 5 },
        freeFromCoveragePercent: 50,
        buyerTexts: {},
      });
    });

    it('spends a two-step code on every change, audits each setting and the facade reads them', async () => {
      const saved = await saveFood({
        changes: [
          { code: 'food-buyer-display', value: 'on', expectedVersion: 0 },
          { code: 'food-entry-label-photo', value: 'on', expectedVersion: 0 },
          { code: 'food-low-sugar-max-g', value: '4', expectedVersion: 0 },
          { code: 'food-free-from-coverage-percent', value: 60, expectedVersion: 0 },
          {
            code: 'food-text-clash-allergy-contains',
            value: 'Contains {names}, which you are allergic to.',
            expectedVersion: 0,
          },
        ],
      });
      expect(saved.ok).toBe(true);
      expect(spentProofs).toEqual(['settings.food-data.change']);
      expect(audit.entries.map(({ action, targetId }) => [action, targetId])).toEqual([
        ['settings.market-setting.changed', 'food-buyer-display'],
        ['settings.market-setting.changed', 'food-entry-label-photo'],
        ['settings.market-setting.number-changed', 'food-low-sugar-max-g'],
        ['settings.market-setting.number-changed', 'food-free-from-coverage-percent'],
        ['settings.market-text-setting.changed', 'food-text-clash-allergy-contains'],
      ]);
      // The audit row says only that a text is set, never the text (ADR-0009).
      expect(audit.entries[4]).toMatchObject({
        before: { set: false },
        after: { set: true, version: 1 },
      });
      expect(JSON.stringify(audit.entries[4])).not.toContain('allergic');
      for (const context of [sellerCtx(), anonymous, system()]) {
        expect(await facade().foodDataSettings(context)).toEqual({
          readable: true,
          buyerDisplay: true,
          labelPhoto: true,
          // The capability's switch (DA2) is on by default; the gateway still checks its gates.
          labelReadReady: true,
          barcode: false,
          thresholds: { lowSugarMax: 4, lowSaltMax: 120, lowCarbMax: 5 },
          freeFromCoveragePercent: 60,
          buyerTexts: {
            'clash-allergy-contains': 'Contains {names}, which you are allergic to.',
          },
        });
      }
      // Emptied back to the site's text: audited as not set, gone from the facade's texts.
      await saveFood({
        changes: [{ code: 'food-text-clash-allergy-contains', value: 'none', expectedVersion: 1 }],
      });
      expect(audit.entries[5]).toMatchObject({
        targetId: 'food-text-clash-allergy-contains',
        before: { set: true },
        after: { set: false, version: 2 },
      });
      expect(JSON.stringify(audit.entries[5])).not.toContain('allergic');
      expect((await facade().foodDataSettings(sellerCtx())).buyerTexts).toEqual({});
      // Switching a method off spends a code too.
      await saveFood({
        changes: [{ code: 'food-entry-label-photo', value: 'off', expectedVersion: 1 }],
      });
      expect(spentProofs).toHaveLength(3);
    });

    it('saves nothing without a fresh two-step code', async () => {
      proofLeft = false;
      const result = await saveFood({
        changes: [{ code: 'food-low-salt-max-mg', value: '100', expectedVersion: 0 }],
      });
      expect(result).toEqual({
        ok: false,
        error: { code: 'second-factor.required', actionKey: 'settings.food-data.change' },
      });
      expect(store.written).toHaveLength(0);
      expect(audit.entries).toHaveLength(0);
    });

    it('refuses the barcode lookup while its licence is not cleared, before any code is spent', async () => {
      const result = await saveFood({
        changes: [{ code: 'food-entry-barcode', value: 'on', expectedVersion: 0 }],
      });
      expect(result).toEqual({
        ok: false,
        error: {
          code: 'validation.failed',
          fields: [{ path: 'food-entry-barcode', code: 'licence-pending' }],
        },
      });
      expect(spentProofs).toHaveLength(0);
      expect(store.written).toHaveLength(0);
    });

    it.each([
      ['a sugar threshold above 50', 'food-low-sugar-max-g', '51'],
      ['a negative salt threshold', 'food-low-salt-max-mg', '-1'],
      ['a salt threshold above 2000', 'food-low-salt-max-mg', '2001'],
      ['a decimal carb threshold', 'food-low-carb-max-g', '2.5'],
      ['a coverage of 0', 'food-free-from-coverage-percent', '0'],
      ['a coverage above 100', 'food-free-from-coverage-percent', '101'],
      ['an unknown method value', 'food-entry-label-photo', 'yes'],
      ['a names text without its placeholder', 'food-text-match', 'Suits you.'],
      ['a names text with it twice', 'food-text-match', '{names} and {names}'],
      ['a count text with the names placeholder', 'food-text-cart-count', '{names} items'],
      ['another placeholder', 'food-text-cart-count', '{count} items for {name}'],
      ['a brace in a text without placeholder', 'food-text-unknown', 'We {cannot} check'],
      ['markup', 'food-text-checking', 'Being <b>checked</b>'],
      ['a text over 200 characters', 'food-text-cart-footer', 'a'.repeat(201)],
      ['a text that starts with a space', 'food-text-cart-footer', ' Check the label.'],
      ['a text that ends with a space', 'food-text-cart-footer', 'Check the label. '],
      ['a double inner space', 'food-text-cart-footer', 'Check  the label.'],
      ['only spaces', 'food-text-cart-footer', '   '],
      ['the word None', 'food-text-cart-footer', 'None'],
      ['a word mixing Latin and Cyrillic letters', 'food-text-cart-footer', 'Ch\u0435ck it.'],
      ['a zero-width space', 'food-text-cart-footer', 'Check\u200Bthe label.'],
      ['a bidi override', 'food-text-cart-footer', 'Check \u202Ethe label.'],
      ['201 characters counted as code points', 'food-text-cart-footer', '\u{1F95C}'.repeat(201)],
    ])('refuses %s', async (_name, code, value) => {
      const result = await saveFood({ changes: [{ code, value, expectedVersion: 0 }] });
      expect(result).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
      expect(store.written).toHaveLength(0);
    });

    it('refuses a stale version, a code of another page, an acting-as session and a seller', async () => {
      await saveFood({
        changes: [{ code: 'food-low-carb-max-g', value: '3', expectedVersion: 0 }],
      });
      expect(
        await saveFood({
          changes: [{ code: 'food-low-carb-max-g', value: '4', expectedVersion: 0 }],
        }),
      ).toMatchObject({ ok: false, error: { code: 'settings.conflict' } });
      expect(
        await saveFood({
          changes: [{ code: 'cart-mode', value: 'single-store', expectedVersion: 0 }],
        }),
      ).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
      const changes = [{ code: 'food-low-carb-max-g', value: '4', expectedVersion: 1 }];
      expect(await saveFood({ changes }, actingAs(adminCtx()))).toMatchObject({
        ok: false,
        error: { code: 'access.denied' },
      });
      expect(await saveFood({ changes }, sellerCtx())).toMatchObject({ ok: false });
    });

    it('takes a text of exactly 200 characters, an emoji counting as one', async () => {
      const value = `${'\u{1F95C}'.repeat(100)}${'a'.repeat(100)}`;
      const result = await saveFood({
        changes: [{ code: 'food-text-cart-footer', value, expectedVersion: 0 }],
      });
      expect(result.ok).toBe(true);
    });

    it('is ready once the method is on, its capability switch being on by default (DA2)', async () => {
      await saveFood({
        changes: [{ code: 'food-entry-label-photo', value: 'on', expectedVersion: 0 }],
      });
      const view = await viewFood();
      expect(view.ok && view.value.labelRead).toEqual({ ready: true, reason: null });
    });

    it('answers every safe value when the store cannot be read', async () => {
      await saveFood({
        changes: [
          { code: 'food-buyer-display', value: 'on', expectedVersion: 0 },
          { code: 'food-entry-label-photo', value: 'on', expectedVersion: 0 },
        ],
      });
      store.failReads = true;
      expect(await facade().foodDataSettings(sellerCtx())).toEqual({
        readable: false,
        buyerDisplay: false,
        labelPhoto: false,
        labelReadReady: false,
        barcode: false,
        thresholds: { lowSugarMax: 0, lowSaltMax: 0, lowCarbMax: 0 },
        freeFromCoveragePercent: 100,
        buyerTexts: {},
      });
    });

    it('says when the display switch holds a value it does not allow, and keeps the rest', async () => {
      await saveFood({
        changes: [
          { code: 'food-buyer-display', value: 'on', expectedVersion: 0 },
          { code: 'food-low-sugar-max-g', value: '4', expectedVersion: 0 },
        ],
      });
      const key = `${market.marketId}/food-buyer-display`;
      store.rows.set(key, { ...store.rows.get(key)!, value: 'maybe' });
      expect(await facade().foodDataSettings(sellerCtx())).toMatchObject({
        readable: false,
        buyerDisplay: false,
        thresholds: { lowSugarMax: 4 },
      });
    });

    it('declares protected keys on the view and the change and an anonymous read', () => {
      expect(ViewFoodDataSettings.access.rule).toEqual({
        kind: 'permissions',
        allOf: ['settings.food-data.view'],
      });
      expect(ChangeFoodDataSettings.access.rule).toEqual({
        kind: 'permissions',
        allOf: ['settings.food-data.manage'],
      });
      expect(SETTINGS_FOOD_DATA_VIEW.protected).toBe(true);
      expect(SETTINGS_FOOD_DATA_MANAGE.protected).toBe(true);
      expect(ReadFoodDataSettings.access.rule).toEqual({ kind: 'anonymous' });
      expect(ReadFoodDataSettingsSystem.access.rule).toEqual({ kind: 'system' });
    });
  });

  describe('buyer reviews (reviews v2 phase 0)', () => {
    const config = markets.get(market.marketId).reviews;
    const defaultOf = () => reviewsDefaultOf(config);
    const view = (context = adminCtx()) =>
      new ViewReviewsSettings(gate, deps, defaultOf).execute(context, {});
    const save = (input: Record<string, unknown>, context = adminCtx()) =>
      new ChangeReviewsSettings(gate, deps, defaultOf).execute(context, input);
    const stop = (input: Record<string, unknown>, context = adminCtx()) =>
      new ChangeReviewsEmergencyStop(gate, deps).execute(context, input);
    const system = () => testCallContext(market, 'system', 'settings-sys-revw');
    const facade = () =>
      new SettingsFacadeImplementation(
        new ReadAiDescriptionWriter(gate, deps),
        new ReadCartMode(gate, deps),
        new ReadMonthlyRevenueTarget(gate, deps),
        undefined,
        undefined,
        undefined,
        undefined,
        new ReadReviewsSettings(gate, deps),
        new ReadReviewsSettingsSystem(gate, deps),
      );
    const valueOf = (rows: readonly { code: string; value: string }[], code: string) =>
      rows.find((row) => row.code === code)?.value;

    it('shows off, every switch on and the Market config numbers, version 0, before any change', async () => {
      const shown = await view();
      if (!shown.ok) throw new Error(shown.error.code);
      expect(shown.value.every((row) => row.version === 0)).toBe(true);
      expect(valueOf(shown.value, 'reviews-status')).toBe('off');
      expect(valueOf(shown.value, 'reviews-emergency-stop')).toBe('off');
      expect(valueOf(shown.value, 'reviews-publish-mode')).toBe('publish-clean');
      expect(valueOf(shown.value, 'reviews-check-phone-number')).toBe('on');
      expect(valueOf(shown.value, 'reviews-review-window-days')).toBe(
        String(config!.reviewWindowDays),
      );
      expect(valueOf(shown.value, 'reviews-daily-cap')).toBe(
        String(config!.maxSubmissionsPerAccountPerDay),
      );
      expect(valueOf(shown.value, 'reviews-repeated-word-share')).toBe(
        String(Math.round(config!.autoChecks.repeatedWordShareBps / 100)),
      );
      expect(valueOf(shown.value, 'reviews-title-mode')).toBe('optional');
      expect(valueOf(shown.value, 'reviews-text-mode')).toBe('optional');
      expect(valueOf(shown.value, 'reviews-title-min-length')).toBe('0');
      // Today's rule (every delivered purchase counts) until an admin narrows it.
      expect(valueOf(shown.value, 'reviews-refunded-orders')).toBe('on');
      expect(valueOf(shown.value, 'reviews-pickup-orders')).toBe('on');
      expect(valueOf(shown.value, 'reviews-anonymous')).toBe('on');
      expect(valueOf(shown.value, 'reviews-question-as-described')).toBe('on');
      expect(valueOf(shown.value, 'reviews-arrived-reason-damaged')).toBe('on');
      expect(valueOf(shown.value, 'reviews-team-group')).toBe('none');
      // Phase 3: buyer reports, their number and four reasons.
      expect(valueOf(shown.value, 'reviews-buyer-report')).toBe('on');
      expect(valueOf(shown.value, 'reviews-buyer-report-threshold')).toBe('2');
      expect(valueOf(shown.value, 'reviews-buyer-report-reason-fake')).toBe('on');
      expect(shown.value).toHaveLength(57);
    });

    it('saves the page all or nothing, audited per setting, and the facade hands the stored rows to reviews', async () => {
      const saved = await save({
        changes: [
          { code: 'reviews-status', value: 'on', expectedVersion: 0 },
          { code: 'reviews-review-window-days', value: '45', expectedVersion: 0 },
        ],
      });
      expect(saved.ok).toBe(true);
      expect(audit.entries.map((entry) => entry.targetId)).toEqual([
        'reviews-status',
        'reviews-review-window-days',
      ]);
      expect(audit.entries[1]).toMatchObject({
        before: { value: config!.reviewWindowDays },
        after: { value: 45 },
      });
      const stale = await save({
        changes: [
          { code: 'reviews-daily-cap', value: '5', expectedVersion: 0 },
          { code: 'reviews-status', value: 'off', expectedVersion: 0 },
        ],
      });
      expect(!stale.ok && stale.error.code).toBe('settings.conflict');
      for (const context of [anonymous, sellerCtx(), adminCtx(), system()]) {
        expect(await facade().reviewsSettings(context)).toEqual({
          'reviews-status': 'on',
          'reviews-review-window-days': '45',
        });
      }
    });

    it('saves and audits the buyer report number and reasons (reviews v2 phase 3)', async () => {
      const saved = await save({
        changes: [
          { code: 'reviews-buyer-report-threshold', value: '3', expectedVersion: 0 },
          { code: 'reviews-buyer-report-reason-fake', value: 'off', expectedVersion: 0 },
        ],
      });
      expect(saved.ok).toBe(true);
      expect(audit.entries).toEqual([
        expect.objectContaining({
          targetId: 'reviews-buyer-report-threshold',
          before: { value: 2 },
          after: { value: 3, version: 1 },
        }),
        expect.objectContaining({ targetId: 'reviews-buyer-report-reason-fake' }),
      ]);
    });

    it('refuses a value outside the bounds or the list, the emergency stop on the page, and negatives-only', async () => {
      for (const [code, value] of [
        ['reviews-review-window-days', '6'],
        ['reviews-body-max-length', '5001'],
        ['reviews-status', 'active'],
        ['reviews-publish-mode', 'hold-negative'],
        ['reviews-emergency-stop', 'on'],
      ]) {
        expect((await save({ changes: [{ code, value, expectedVersion: 0 }] })).ok).toBe(false);
      }
      expect(store.written).toHaveLength(0);
    });

    it('spends a fresh two-step proof for the page and the stop, and saves nothing without one', async () => {
      proofLeft = false;
      expect(
        await save({ changes: [{ code: 'reviews-status', value: 'on', expectedVersion: 0 }] }),
      ).toEqual({
        ok: false,
        error: { code: 'second-factor.required', actionKey: 'settings.reviews.change' },
      });
      expect(await stop({ value: 'on', expectedVersion: 0, note: 'Abuse wave' })).toEqual({
        ok: false,
        error: { code: 'second-factor.required', actionKey: 'settings.reviews.change' },
      });
      expect(store.written).toHaveLength(0);
      proofLeft = true;
      expect((await stop({ value: 'on', expectedVersion: 0, note: 'Abuse wave' })).ok).toBe(true);
      expect(spentProofs).toEqual(['settings.reviews.change']);
    });

    it('always needs a reason for the stop', async () => {
      expect(await stop({ value: 'on', expectedVersion: 0, note: ' ' })).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'note', code: 'required' }] },
      });
    });

    it('reviews the status, the stop and the publish mode at high risk, the rest at the area risk', async () => {
      review.review('marketplace');
      await save({
        changes: [
          { code: 'reviews-status', value: 'internal', expectedVersion: 0 },
          { code: 'reviews-publish-mode', value: 'hold-all', expectedVersion: 0 },
          { code: 'reviews-daily-cap', value: '5', expectedVersion: 0 },
        ],
        note: 'Team trial first',
      });
      await stop({ value: 'on', expectedVersion: 0, note: 'Abuse wave' });
      expect(review.opened.map((opened) => [opened.subjectRef, opened.risk])).toEqual([
        ['reviews-status', 'high'],
        ['reviews-publish-mode', 'high'],
        ['reviews-daily-cap', undefined],
        ['reviews-emergency-stop', 'high'],
      ]);
    });

    it('lists the history of one reviews setting, and no other setting', async () => {
      await save({ changes: [{ code: 'reviews-status', value: 'on', expectedVersion: 0 }] });
      const names = {
        namesOf: (_c: CallContext, ids: readonly string[]) =>
          Promise.resolve(new Map(ids.map((accountId) => [accountId, 'Leila Admin']))),
      };
      const history = await new ViewReviewsHistory(gate, { settings: deps, names }).execute(
        adminCtx(),
        { code: 'reviews-status' },
      );
      expect(history.ok && history.value.map((row) => [row.version, row.value])).toEqual([
        [1, 'on'],
      ]);
      const other = await new ViewReviewsHistory(gate, { settings: deps, names }).execute(
        adminCtx(),
        { code: 'offer-review-mode' },
      );
      expect(other.ok).toBe(false);
    });

    it('answers null to reviews when the store cannot be read, and the safe value for a bad row', async () => {
      store.rows.set(`${market.marketId}/reviews-status`, {
        code: 'reviews-status',
        value: 'active',
        version: 1,
        updatedAt: T0,
        updatedBy: ADMIN,
      });
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      try {
        expect(await facade().reviewsSettings(anonymous)).toEqual({ 'reviews-status': 'off' });
        store.failReads = true;
        expect(await facade().reviewsSettings(anonymous)).toBeNull();
        expect(await facade().reviewsSettings(system())).toBeNull();
      } finally {
        warn.mockRestore();
      }
    });

    it('is read by the anonymous twin and the system twin only', () => {
      expect(ReadReviewsSettings.access.rule).toEqual({ kind: 'anonymous' });
      expect(ReadReviewsSettingsSystem.access.rule).toEqual({ kind: 'system' });
    });

    it('refuses a minimum length above the maximum, named on the setting changed', async () => {
      const max = config!.titleMaxLength;
      const saved = await save({
        changes: [{ code: 'reviews-title-max-length', value: '20', expectedVersion: 0 }],
      });
      expect(saved.ok).toBe(true);
      expect(
        await save({
          changes: [{ code: 'reviews-title-min-length', value: '21', expectedVersion: 0 }],
        }),
      ).toEqual({
        ok: false,
        error: {
          code: 'validation.failed',
          fields: [{ path: 'reviews-title-min-length', code: 'range' }],
        },
      });
      expect(
        (
          await save({
            changes: [
              { code: 'reviews-title-min-length', value: '21', expectedVersion: 0 },
              { code: 'reviews-title-max-length', value: String(max), expectedVersion: 1 },
            ],
          })
        ).ok,
      ).toBe(true);
    });

    it('saves the Team group by its id at high risk, audits it by id, and refuses a non-id', async () => {
      review.review('marketplace');
      const group = id<'CustomerGroup'>(0x7ea);
      expect(
        (
          await save({
            changes: [{ code: 'reviews-team-group', value: 'Team', expectedVersion: 0 }],
          })
        ).ok,
      ).toBe(false);
      const saved = await save({
        changes: [{ code: 'reviews-team-group', value: group, expectedVersion: 0 }],
        note: 'Team trial group',
      });
      expect(saved.ok).toBe(true);
      expect(audit.entries.at(-1)).toMatchObject({
        action: 'settings.reviews-team-group.changed',
        after: { groupId: group, version: 1 },
      });
      expect(review.opened.map((opened) => [opened.subjectRef, opened.risk])).toEqual([
        ['reviews-team-group', 'high'],
      ]);
      expect(
        (
          await save({
            changes: [{ code: 'reviews-team-group', value: 'none', expectedVersion: 1 }],
            note: 'Trial over',
          })
        ).ok,
      ).toBe(true);
      expect(audit.entries.at(-1)).toMatchObject({ after: { version: 2 } });
    });

    describe('blocked words', () => {
      let words: MemoryBlockedWords;
      let outbox: RecordingOutbox;
      let live: LiveBlockedWords;
      let cached: CachedBlockedWords;
      let wordDeps: BlockedWordsDependencies;
      let seedDeps: SeedBlockedWordsDependencies;
      const config = markets.get(market.marketId);
      const starter = config.contentFilter!.blockedTerms;
      const reviewsFallback = [
        ...new Set([...starter, ...(config.reviews?.autoChecks.blockedTerms ?? [])]),
      ];
      const system = testCallContext(market, 'system', 'settings-sys-words');
      beforeEach(() => {
        words = new MemoryBlockedWords();
        outbox = new RecordingOutbox();
        live = new LiveBlockedWords(markets);
        cached = new CachedBlockedWords({ unitOfWork: deps.unitOfWork, words }, live, {
          all: () => [market],
        });
        const clock = new FixedClock(T0);
        const ids = new SequenceIdGenerator(clock);
        wordDeps = {
          unitOfWork: deps.unitOfWork,
          words,
          settings: store,
          audit,
          stepUp,
          outbox,
          ids,
          clock,
          listChanged: (target) => cached.refresh(target),
        };
        seedDeps = {
          unitOfWork: deps.unitOfWork,
          words,
          settings: store,
          audit,
          outbox,
          ids,
          clock,
          starterWords: () => ({
            defaultLanguage: config.defaultLocale,
            terms: starter,
            termLanguages: config.contentFilter!.termLanguages ?? {},
            termCategories: config.contentFilter!.termCategories ?? {},
          }),
          listChanged: (target) => cached.refresh(target),
        };
      });
      const add = (input: Record<string, unknown>, context = adminCtx()) =>
        new AddReviewsBlockedWords(gate, wordDeps).execute(context, input);
      const remove = (input: Record<string, unknown>, context = adminCtx()) =>
        new RemoveReviewsBlockedWord(gate, wordDeps).execute(context, input);
      const list = (context = adminCtx()) =>
        new ViewReviewsBlockedWords(gate, wordDeps).execute(context, {});
      const seed = (context = system) => new SeedBlockedWords(gate, seedDeps).execute(context, {});
      const wordsFacade = () =>
        new SettingsFacadeImplementation(
          new ReadAiDescriptionWriter(gate, deps),
          new ReadCartMode(gate, deps),
          new ReadMonthlyRevenueTarget(gate, deps),
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          new ReadReviewsBlockedWords(gate, cached),
        );
      const categoryOf = (word: string) => {
        const row = words.rows.find((r) => r.record.word === word && !r.removed)!;
        return words.categoryRows.find((c) => c.record.id === row.record.categoryId)!.record.code;
      };

      it('adds folded words once per language, audited by row id, under the page lock', async () => {
        const added = await add({
          language: 'en',
          words: ['  Bad   WORD ', 'bad word', 'ｃｒａｐ'],
        });
        if (!added.ok) throw new Error(added.error.code);
        expect(added.value.added.map((row) => row.word)).toEqual(['bad word', 'crap']);
        expect(added.value.alreadyListed).toBe(0);
        expect(store.locked).toEqual([`${market.marketId}/reviews`]);
        expect(spentProofs).toEqual(['settings.reviews.change']);
        expect(audit.entries.map((entry) => [entry.action, entry.targetId])).toEqual(
          added.value.added.map((row) => ['settings.reviews-blocked-word.added', row.id]),
        );
        const again = await add({ language: 'en', words: ['crap'] });
        expect(again.ok && again.value).toEqual({ added: [], alreadyListed: 1 });
        // Nothing new: no second proof spent, no version moved.
        expect(spentProofs).toHaveLength(1);
        expect(outbox.events).toHaveLength(1);
        expect((await add({ language: 'fa', words: ['crap'] })).ok).toBe(true);
        const shown = await list();
        expect(shown.ok && shown.value.map((row) => [row.language, row.word])).toEqual([
          ['en', 'bad word'],
          ['en', 'crap'],
          ['fa', 'crap'],
        ]);
        // The Market was never seeded: the Market file's list still counts beside the admins' words.
        expect(await wordsFacade().reviewsBlockedWords(anonymous)).toEqual([
          ...reviewsFallback,
          'bad word',
          'crap',
        ]);
      });

      it('puts a Reviews page word in the starter category Profanity, made if missing, and moves the list version', async () => {
        const added = await add({ language: 'en', words: ['bad'] });
        expect(added.ok).toBe(true);
        expect(words.categoryRows.map((row) => row.record.code)).toEqual([
          'profanity',
          'sexual',
          'hate',
          'political',
          'cultural-religious',
          'other',
        ]);
        expect(categoryOf('bad')).toBe('profanity');
        expect(words.rows[0]!.record).toMatchObject({ source: 'admin', note: null });
        expect(outbox.events).toEqual([
          {
            type: 'settings.blocked-words-changed.v1',
            aggregateVersion: 1,
            payload: { change: 'words-added' },
          },
        ]);
        // This server's snapshot followed at once: the content filter refuses the word now.
        expect(new ContentFilter(markets, live).isBlocked(market, 'so bad')).toBe(true);
      });

      it('refuses a bad language, a bad word, an empty or long list and too many words', async () => {
        for (const input of [
          { language: 'EN', words: ['bad'] },
          { language: 'english', words: ['bad'] },
          { language: 'en', words: [] },
          { language: 'en', words: ['x'] },
          { language: 'en', words: ['a'.repeat(65)] },
          { language: 'en', words: Array.from({ length: 51 }, (_, i) => `word${i}`) },
        ]) {
          const added = await add(input);
          expect(!added.ok && added.error.code).toBe('validation.failed');
        }
        for (let batch = 0; batch < 10; batch += 1) {
          const added = await add({
            language: 'en',
            words: Array.from({ length: 50 }, (_, i) => `w${batch}x${i}`),
          });
          expect(added.ok).toBe(true);
        }
        expect(await add({ language: 'en', words: ['one more'] })).toEqual({
          ok: false,
          error: { code: 'validation.failed', fields: [{ path: 'words', code: 'too-many' }] },
        });
        expect((await add({ language: 'ar', words: ['one more'] })).ok).toBe(true);
      });

      it('saves nothing without a fresh two-step proof, and refuses acting-as', async () => {
        proofLeft = false;
        expect(await add({ language: 'en', words: ['bad'] })).toEqual({
          ok: false,
          error: { code: 'second-factor.required', actionKey: 'settings.reviews.change' },
        });
        expect(words.rows).toHaveLength(0);
        expect(outbox.events).toHaveLength(0);
        proofLeft = true;
        const added = await add({ language: 'en', words: ['bad'] }, actingAs(adminCtx()));
        expect(added.ok).toBe(false);
        expect(words.rows).toHaveLength(0);
      });

      it('removes a live word once, audited, and answers the same for a word gone already', async () => {
        const added = await add({ language: 'en', words: ['bad'] });
        if (!added.ok) throw new Error(added.error.code);
        const wordId = added.value.added[0]!.id;
        expect(await remove({ id: wordId })).toEqual({ ok: true, value: { id: wordId } });
        expect(await remove({ id: wordId })).toEqual({ ok: true, value: { id: wordId } });
        expect(spentProofs).toHaveLength(2);
        expect(audit.entries.map((entry) => entry.action)).toEqual([
          'settings.reviews-blocked-word.added',
          'settings.reviews-blocked-word.removed',
        ]);
        expect(outbox.events.map((event) => [event.aggregateVersion, event.payload])).toEqual([
          [1, { change: 'words-added' }],
          [2, { change: 'word-removed' }],
        ]);
        expect(await wordsFacade().reviewsBlockedWords(anonymous)).toEqual(reviewsFallback);
        expect((await remove({ id: 'not-an-id' })).ok).toBe(false);
      });

      it("seeds the starter categories and the Market file's words once, each word audited", async () => {
        const seeded = await seed();
        expect(seeded).toEqual({
          ok: true,
          value: { categoriesAdded: 6, wordsAdded: starter.length },
        });
        expect(words.rows.every((row) => row.record.source === 'base')).toBe(true);
        expect(words.rows.every((row) => row.record.addedBy === null)).toBe(true);
        expect(audit.entries).toHaveLength(starter.length);
        expect(outbox.events).toEqual([
          {
            type: 'settings.blocked-words-changed.v1',
            aggregateVersion: 1,
            payload: { change: 'seeded' },
          },
        ]);
        // Languages and categories as the Market file places them; the rest default.
        const languages = config.contentFilter!.termLanguages ?? {};
        for (const row of words.rows) {
          const term = starter.find((t) => t.toLowerCase() === row.record.word)!;
          expect(row.record.language).toBe(languages[term] ?? config.defaultLocale);
          expect(categoryOf(row.record.word)).toBe(
            config.contentFilter!.termCategories?.[term] ?? 'profanity',
          );
        }
        // A second run adds nothing.
        expect(await seed()).toEqual({ ok: true, value: { categoriesAdded: 0, wordsAdded: 0 } });
        expect(outbox.events).toHaveLength(1);
        // Only the system actor seeds.
        expect((await seed(adminCtx())).ok).toBe(false);
      });

      it('lets an admin remove a starter word for good (owner decision Q1)', async () => {
        await seed();
        const [first] = starter;
        const row = words.rows.find((r) => r.record.word === first!.toLowerCase())!;
        expect(await wordsFacade().reviewsBlockedWords(anonymous)).toContain(row.record.word);
        expect((await remove({ id: row.record.id })).ok).toBe(true);
        // Seeded: the Market file's list no longer stands in, so the word is gone everywhere.
        expect(await wordsFacade().reviewsBlockedWords(anonymous)).not.toContain(row.record.word);
        expect(new ContentFilter(markets, live).isBlocked(market, row.record.word)).toBe(false);
        // And the seed does not bring it back.
        expect(await seed()).toEqual({ ok: true, value: { categoriesAdded: 0, wordsAdded: 0 } });
        expect(words.rows.filter((r) => r.record.word === row.record.word && !r.removed)).toEqual(
          [],
        );
      });

      it("keeps the last snapshot, or the Market file's list, when the store cannot be read", async () => {
        const added = await add({ language: 'en', words: ['bad'] });
        expect(added.ok).toBe(true);
        words.failReads = true;
        const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
        try {
          expect(await wordsFacade().reviewsBlockedWords(anonymous)).toEqual([
            ...reviewsFallback,
            'bad',
          ]);
          // A server that never read the list answers the Market file's list.
          const fresh = new CachedBlockedWords(
            { unitOfWork: deps.unitOfWork, words },
            new LiveBlockedWords(markets),
            { all: () => [market] },
          );
          expect(await fresh.termsFor(market, 'reviews')).toEqual(reviewsFallback);
        } finally {
          warn.mockRestore();
        }
      });

      it('is reached by the right keys', () => {
        expect(ViewReviewsBlockedWords.access.rule).toEqual({
          kind: 'permissions',
          allOf: ['settings.reviews.view'],
        });
        expect(AddReviewsBlockedWords.access.rule).toEqual({
          kind: 'permissions',
          allOf: ['settings.reviews.manage'],
        });
        expect(RemoveReviewsBlockedWord.access.rule).toEqual({
          kind: 'permissions',
          allOf: ['settings.reviews.manage'],
        });
        expect(ReadReviewsBlockedWords.access.rule).toEqual({ kind: 'anonymous' });
        expect(SeedBlockedWords.access.rule).toEqual({ kind: 'system' });
      });

      describe('content page (phase 3)', () => {
        let contentDeps: ContentWordsDependencies;
        beforeEach(async () => {
          // The seed job has made the starter categories (no starter words: the tests count words).
          await ensureStarterCategories(wordDeps, market, T0);
          audit.entries.length = 0;
          outbox.events.length = 0;
          contentDeps = {
            ...wordDeps,
            sheetWriter: { xlsx: () => (async function* () {})() },
            fileParser: {
              format: 'xlsx',
              sniff: () => false,
              parse: () => Promise.reject(new Error('unused')),
            },
          };
        });
        const run = <T>(
          useCase: new (
            g: typeof gate,
            d: ContentWordsDependencies,
          ) => { execute: (c: CallContext, i: never) => Promise<T> },
          input: Record<string, unknown>,
          context = adminCtx(),
        ) => new useCase(gate, contentDeps).execute(context, input as never);
        const categories = async () => {
          const shown = await run(ViewBlockedWordCategories, {});
          if (!shown.ok) throw new Error(shown.error.code);
          return shown.value;
        };

        it('lists one language with views, filters, sort, counts and the language menu', async () => {
          const profanity = (await categories()).find((c) => c.code === 'profanity')!;
          await run(AddContentBlockedWords, {
            language: 'en',
            categoryId: profanity.id,
            words: ['x1'],
          });
          const hate = (await categories()).find((c) => c.code === 'hate')!;
          await run(AddContentBlockedWords, {
            language: 'en',
            categoryId: hate.id,
            words: ['bravo', 'alpha'],
            note: 'seen',
          });
          await run(AddContentBlockedWords, {
            language: 'fa',
            categoryId: profanity.id,
            words: ['کلمه'],
          });
          const all = await run(ListContentBlockedWords, { language: 'en' });
          if (!all.ok) throw new Error(all.error.code);
          expect(all.value.items.map((row) => row.word)).toEqual(['alpha', 'bravo', 'x1']);
          expect(all.value.counts).toEqual({ live: 3, removed: 0, all: 3 });
          expect(all.value.limit).toBe(500);
          expect(all.value.languages.map((l) => [l.code, l.englishName, l.live])).toEqual([
            ['en', 'English', 3],
            ['fa', 'Persian', 1],
          ]);
          const filtered = await run(ListContentBlockedWords, {
            language: 'en',
            category: hate.id,
            q: 'ALP',
          });
          expect(filtered.ok && filtered.value.items.map((row) => row.word)).toEqual(['alpha']);
          const note = await run(ListContentBlockedWords, {
            language: 'en',
            q: 'seen',
            sort: 'added',
            direction: 'desc',
          });
          expect(note.ok && note.value.items).toHaveLength(2);
          const bad = await run(ListContentBlockedWords, { language: 'en', view: 'nope' });
          expect(bad).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
          expect(await run(ListContentBlockedWords, { language: 'EN!' })).toMatchObject({
            ok: false,
          });
          expect(await run(ListContentBlockedWords, { language: 'en', stray: '1' })).toMatchObject({
            ok: false,
          });
        });

        it('adds in a chosen category with a note, spends one proof, and refuses an archived or unknown category', async () => {
          const hate = (await categories()).find((c) => c.code === 'hate')!;
          spentProofs.length = 0;
          const added = await run(AddContentBlockedWords, {
            language: 'en',
            categoryId: hate.id,
            words: ['one', 'two'],
            note: ' n ',
          });
          if (!added.ok) throw new Error(added.error.code);
          expect(added.value.added).toHaveLength(2);
          expect(spentProofs).toEqual(['settings.content.change']);
          expect(words.rows[0]!.record).toMatchObject({
            categoryId: hate.id,
            note: 'n',
            source: 'admin',
          });
          const unknown = await run(AddContentBlockedWords, {
            language: 'en',
            categoryId: hate.id.replace(/.$/, 'f'),
            words: ['z1'],
          });
          expect(unknown).toMatchObject({
            ok: false,
            error: { code: 'blocked-words.category-not-found' },
          });
          expect(
            await run(AddContentBlockedWords, { language: 'en', categoryId: 'x', words: ['z1'] }),
          ).toMatchObject({ ok: false });
        });

        it('removes and moves words in bulk, audited by row id, and skips what is gone or already there', async () => {
          const [profanity, hate] = [
            (await categories()).find((c) => c.code === 'profanity')!,
            (await categories()).find((c) => c.code === 'hate')!,
          ];
          const added = await run(AddContentBlockedWords, {
            language: 'en',
            categoryId: profanity.id,
            words: ['aa', 'bb', 'cc'],
          });
          if (!added.ok) throw new Error(added.error.code);
          const [a, b, c] = added.value.added.map((row) => row.id);
          spentProofs.length = 0;
          audit.entries.length = 0;
          // An id that is no live word (here a category's) is skipped.
          const movedOk = await run(MoveContentBlockedWords, {
            ids: [a, b, profanity.id],
            categoryId: hate.id,
          });
          expect(movedOk.ok && movedOk.value.moved).toBe(2);
          expect(audit.entries.map((entry) => [entry.action, entry.targetId])).toEqual([
            ['settings.blocked-word.category-changed', a],
            ['settings.blocked-word.category-changed', b],
          ]);
          // Moving again changes nothing: no proof spent.
          spentProofs.length = 0;
          const again = await run(MoveContentBlockedWords, { ids: [a, b], categoryId: hate.id });
          expect(again.ok && again.value.moved).toBe(0);
          expect(spentProofs).toEqual([]);
          const removed = await run(RemoveContentBlockedWords, { ids: [a, c] });
          expect(removed.ok && removed.value.removed).toBe(2);
          expect(spentProofs).toEqual(['settings.content.change']);
          spentProofs.length = 0;
          const gone = await run(RemoveContentBlockedWords, { ids: [a] });
          expect(gone.ok && gone.value.removed).toBe(0);
          expect(spentProofs).toEqual([]);
          const view = await run(ListContentBlockedWords, { language: 'en', view: 'removed' });
          expect(view.ok && view.value.items.map((row) => row.word)).toEqual(['aa', 'cc']);
          expect(view.ok && view.value.counts).toEqual({ live: 1, removed: 2, all: 3 });
          expect(await run(RemoveContentBlockedWords, { ids: [] })).toMatchObject({ ok: false });
        });

        it('makes, changes, archives and restores categories; archive needs an empty one; versions guard changes', async () => {
          const made = await run(MakeBlockedWordCategory, {
            names: { en: 'Spam', fa: 'هرزنامه' },
            actions: { catalogue: 'refuse', reviews: 'hold', assistant: 'off' },
          });
          if (!made.ok) throw new Error(made.error.code);
          expect(made.value).toMatchObject({ version: 1, code: null, archived: false });
          const dupe = await run(MakeBlockedWordCategory, {
            names: { en: 'spam' },
            actions: { catalogue: 'refuse', reviews: 'hold', assistant: 'off' },
          });
          expect(dupe).toMatchObject({
            ok: false,
            error: { fields: [{ path: 'names', code: 'duplicate' }] },
          });
          const badActions = await run(MakeBlockedWordCategory, {
            names: { en: 'X1' },
            actions: { catalogue: 'nope' },
          });
          expect(badActions).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
          const id = made.value.id;
          const base = {
            id,
            expectedVersion: 1,
            names: { en: 'Spam' },
            actions: { catalogue: 'hold', reviews: 'hold', assistant: 'off' },
            archived: false,
          };
          const changed = await run(ChangeBlockedWordCategory, base);
          expect(changed.ok && changed.value.version).toBe(2);
          expect(audit.entries.at(-1)).toMatchObject({
            action: 'settings.blocked-word-category.edited',
            targetId: id,
            after: { version: 2 },
          });
          expect(await run(ChangeBlockedWordCategory, base)).toMatchObject({
            ok: false,
            error: { code: 'settings.conflict' },
          });
          // A word in the category blocks the archive until it moves or goes.
          const addedWord = await run(AddContentBlockedWords, {
            language: 'en',
            categoryId: id,
            words: ['spamword'],
          });
          if (!addedWord.ok) throw new Error(addedWord.error.code);
          const archive = { ...base, expectedVersion: 2, archived: true };
          expect(await run(ChangeBlockedWordCategory, archive)).toMatchObject({
            ok: false,
            error: { code: 'blocked-words.category-not-empty' },
          });
          await run(RemoveContentBlockedWords, { ids: [addedWord.value.added[0]!.id] });
          const archived = await run(ChangeBlockedWordCategory, archive);
          expect(archived.ok && archived.value.archived).toBe(true);
          expect(audit.entries.at(-1)).toMatchObject({
            action: 'settings.blocked-word-category.archived',
            targetId: id,
          });
          const refusedWord = await run(AddContentBlockedWords, {
            language: 'en',
            categoryId: id,
            words: ['late'],
          });
          expect(refusedWord).toMatchObject({
            ok: false,
            error: { fields: [{ path: 'categoryId', code: 'archived' }] },
          });
          const restored = await run(ChangeBlockedWordCategory, { ...base, expectedVersion: 3 });
          expect(restored.ok && restored.value.archived).toBe(false);
          expect(audit.entries.at(-1)).toMatchObject({
            action: 'settings.blocked-word-category.restored',
          });
          // No audit row, event or error carries a category name.
          expect(JSON.stringify(audit.entries)).not.toContain('Spam');
          expect(JSON.stringify(outbox.events)).not.toContain('Spam');
        });

        it('tests a text against the live words and the strictest action per area', async () => {
          const list = await categories();
          const hate = list.find((c) => c.code === 'hate')!;
          const cultural = list.find((c) => c.code === 'cultural-religious')!;
          await run(AddContentBlockedWords, {
            language: 'en',
            categoryId: hate.id,
            words: ['badone'],
          });
          await run(AddContentBlockedWords, {
            language: 'en',
            categoryId: cultural.id,
            words: ['touchy'],
          });
          const clear = await run(TestBlockedText, { text: 'a nice sentence' });
          expect(clear.ok && clear.value.hits).toEqual([]);
          expect(clear.ok && clear.value.outcome).toEqual({
            catalogue: 'clear',
            reviews: 'clear',
            assistant: 'clear',
          });
          const touchy = await run(TestBlockedText, { text: 'This is Touchy.' });
          expect(touchy.ok && touchy.value.outcome).toEqual({
            catalogue: 'hold',
            reviews: 'hold',
            assistant: 'clear',
          });
          const both = await run(TestBlockedText, { text: 'touchy and b@done' });
          expect(both.ok && both.value.outcome).toEqual({
            catalogue: 'refuse',
            reviews: 'hold',
            assistant: 'refuse',
          });
          expect(both.ok && both.value.hits.map((hit) => hit.word).sort()).toEqual([
            'badone',
            'touchy',
          ]);
          expect(await run(TestBlockedText, { text: '   ' })).toMatchObject({ ok: false });
          // Read only: no proof, no audit row, no version move.
          expect(audit.entries.some((entry) => String(entry.action).includes('test'))).toBe(false);
        });

        it('exports one language as an importable sheet and all languages in one', async () => {
          const profanity = (await categories()).find((c) => c.code === 'profanity')!;
          await run(AddContentBlockedWords, {
            language: 'en',
            categoryId: profanity.id,
            words: ['=cmd', 'plain'],
          });
          await run(AddContentBlockedWords, {
            language: 'fa',
            categoryId: profanity.id,
            words: ['کلمه'],
          });
          const read = async (input: Record<string, unknown>) => {
            const written: string[][] = [];
            contentDeps = {
              ...contentDeps,
              sheetWriter: {
                xlsx: (name, rows) =>
                  (async function* () {
                    written.push([`sheet:${name}`]);
                    for await (const row of rows) written.push([...row]);
                    yield new Uint8Array();
                  })(),
              },
            };
            const file = await run(ExportContentBlockedWords, input);
            if (!file.ok) throw new Error(file.error.code);
            for await (const chunk of file.value.chunks) void chunk;
            return { written, file: file.value };
          };
          const en = await read({ language: 'en', format: 'xlsx', columns: 'note,source' });
          expect(en.written).toEqual([
            ['sheet:English'],
            ['Word', 'Category', 'Note', 'Source'],
            ['=cmd', 'Profanity', '', 'admin'],
            ['plain', 'Profanity', '', 'admin'],
          ]);
          const all = await read({ language: 'all', format: 'xlsx' });
          expect(all.written[0]).toEqual(['sheet:All languages']);
          expect(all.written[1]).toEqual(['Language', 'Word', 'Category']);
          expect(all.written).toHaveLength(5);
          const picked = await read({
            language: 'en',
            format: 'xlsx',
            ids: words.rows[1]!.record.id,
          });
          expect(picked.written).toHaveLength(3);
          expect(
            await run(ExportContentBlockedWords, { language: 'en', format: 'pdf' }),
          ).toMatchObject({ ok: false });
        });

        it('imports the language sheet: dry run spends nothing, repeated and unknown rows are refused', async () => {
          const profanity = (await categories()).find((c) => c.code === 'profanity')!;
          await run(AddContentBlockedWords, {
            language: 'en',
            categoryId: profanity.id,
            words: ['listed'],
          });
          const table = {
            format: 'xlsx' as const,
            header: ['Word', 'Category', 'Note'],
            rowCount: 6,
            rows: [
              ['New One', 'hate', 'n1'],
              ['listed', '', ''],
              ['new one', '', ''],
              ['x', '', ''],
              ['fine', 'No such', ''],
              ['شی', 'Sexual', ''],
            ].map((cells, index) => ({ rowNumber: index + 2, cells })),
          };
          contentDeps = {
            ...contentDeps,
            fileParser: {
              format: 'xlsx',
              sniff: () => true,
              parse: () => Promise.resolve({ ok: true, value: table }),
            },
          };
          const data = Buffer.from('PK-stub').toString('base64');
          spentProofs.length = 0;
          const check = await run(ImportContentBlockedWords, {
            language: 'en',
            data,
            dryRun: true,
          });
          if (!check.ok) throw new Error(check.error.code);
          expect(check.value).toMatchObject({
            dryRun: true,
            rowsRead: 6,
            toAdd: 2,
            added: 0,
            alreadyListed: 1,
            refused: 3,
          });
          expect(check.value.refusedRows.map((row) => [row.row, row.reason])).toEqual([
            [4, 'repeated-in-file'],
            [5, 'word'],
            [6, 'category'],
          ]);
          expect(spentProofs).toEqual([]);
          const done = await run(ImportContentBlockedWords, { language: 'en', data });
          expect(done.ok && done.value.added).toBe(2);
          expect(spentProofs).toEqual(['settings.content.change']);
          expect(
            words.rows.filter((row) => row.record.language === 'en').map((row) => row.record.word),
          ).toEqual(['listed', 'new one', 'شی']);
          expect(JSON.stringify(done)).not.toContain('new one');
          expect(
            await run(ImportContentBlockedWords, { language: 'en', data: '###' }),
          ).toMatchObject({ ok: false });
        });

        it('refuses an import file over 45,000 bytes before reading it', async () => {
          const huge = 'A'.repeat(60_004);
          expect(
            await run(ImportContentBlockedWords, { language: 'en', data: huge }),
          ).toMatchObject({ ok: false, error: { code: 'file.too-large', maxBytes: 45_000 } });
        });

        it('is reached by the content keys and refuses an acting-as or seller caller', async () => {
          const view = { kind: 'permissions', allOf: ['settings.content.view'] };
          const manage = { kind: 'permissions', allOf: ['settings.content.manage'] };
          for (const type of [
            ListContentBlockedWords,
            CountContentBlockedWords,
            ExportContentBlockedWords,
            ViewBlockedWordCategories,
            TestBlockedText,
          ]) {
            expect(type.access.rule).toEqual(view);
          }
          for (const type of [
            AddContentBlockedWords,
            ImportContentBlockedWords,
            RemoveContentBlockedWords,
            MoveContentBlockedWords,
            MakeBlockedWordCategory,
            ChangeBlockedWordCategory,
          ]) {
            expect(type.access.rule).toEqual(manage);
          }
          const noProof = await (async () => {
            proofLeft = false;
            try {
              return await run(AddContentBlockedWords, {
                language: 'en',
                categoryId: (await categories()).find((c) => c.code === 'hate')!.id,
                words: ['q1'],
              });
            } finally {
              proofLeft = true;
            }
          })();
          expect(noProof).toMatchObject({ ok: false, error: { code: 'second-factor.required' } });
          expect(words.rows).toHaveLength(0);
        });
      });
    });
  });
});

describe('social media and business details audit targets', () => {
  it('lists every switch among the choice targets and every link and business detail among the text targets', () => {
    const social = SETTING_DEFINITIONS.filter((d) => SOCIAL_CODES.includes(d.code));
    expect(social).toHaveLength(18);
    const business = SETTING_DEFINITIONS.filter((d) => BUSINESS_CODES.includes(d.code));
    expect(business).toHaveLength(8);
    const switches = social.filter((d) => d.code.endsWith('-enabled')).map((d) => d.code);
    const texts = [
      ...social.filter((d) => !d.code.endsWith('-enabled')).map((d) => d.code),
      ...business.map((d) => d.code),
    ];
    expect(
      switches.filter((code) => !(SETTING_TARGET_IDS as readonly string[]).includes(code)),
    ).toEqual([]);
    expect([...texts, ...FOOD_TEXT_CODES].sort()).toEqual([...TEXT_SETTING_TARGET_IDS].sort());
  });
});

describe('reviews settings audit targets', () => {
  // The audit writer checks each entry's target against its action's enum, which the unit fakes do
  // not: a whole-number setting missing from the number list would fail to save for real.
  it('lists every whole-number reviews setting among the number targets, every other among the rest', () => {
    const reviews = SETTING_DEFINITIONS.filter((d) => REVIEWS_CODES.includes(d.code));
    const numbers = reviews.filter((d) => d.integer !== undefined).map((d) => d.code);
    const choices = reviews.filter((d) => d.integer === undefined).map((d) => d.code);
    expect(
      numbers.filter((code) => !(NUMBER_SETTING_TARGET_IDS as readonly string[]).includes(code)),
    ).toEqual([]);
    expect(
      choices.filter(
        (code) =>
          code !== 'reviews-team-group' &&
          !(SETTING_TARGET_IDS as readonly string[]).includes(code),
      ),
    ).toEqual([]);
  });
});

describe('storefront listing settings audit targets', () => {
  it('lists the style among the choice targets and every number among the number targets', () => {
    const rows = SETTING_DEFINITIONS.filter((d) => STOREFRONT_LISTING_CODES.includes(d.code));
    expect(rows).toHaveLength(4);
    const numbers = rows.filter((d) => d.integer !== undefined).map((d) => d.code);
    const choices = rows.filter((d) => d.integer === undefined).map((d) => d.code);
    expect(
      numbers.filter((code) => !(NUMBER_SETTING_TARGET_IDS as readonly string[]).includes(code)),
    ).toEqual([]);
    expect(
      choices.filter((code) => !(SETTING_TARGET_IDS as readonly string[]).includes(code)),
    ).toEqual([]);
  });
});

describe('food data settings', () => {
  it('lists the switches among the choice targets and every number among the number targets', () => {
    const rows = SETTING_DEFINITIONS.filter((d) => FOOD_DATA_CODES.includes(d.code));
    expect(rows).toHaveLength(19);
    const numbers = rows.filter((d) => d.integer !== undefined).map((d) => d.code);
    const texts = rows.filter((d) => FOOD_TEXT_CODES.includes(d.code)).map((d) => d.code);
    expect(texts).toHaveLength(12);
    expect(
      texts.filter((code) => !(TEXT_SETTING_TARGET_IDS as readonly string[]).includes(code)),
    ).toEqual([]);
    const choices = rows
      .filter((d) => d.integer === undefined && !FOOD_TEXT_CODES.includes(d.code))
      .map((d) => d.code);
    expect(
      numbers.filter((code) => !(NUMBER_SETTING_TARGET_IDS as readonly string[]).includes(code)),
    ).toEqual([]);
    expect(
      choices.filter((code) => !(SETTING_TARGET_IDS as readonly string[]).includes(code)),
    ).toEqual([]);
  });

  it('reads the label status from the stop and the capability switch, failing closed', () => {
    expect(labelReadStatus(null, true)).toEqual({ ready: false, reason: 'unreadable' });
    expect(labelReadStatus({}, false)).toEqual({ ready: false, reason: 'method-off' });
    expect(labelReadStatus({ 'ai-gateway-emergency-stop': 'on' }, true)).toEqual({
      ready: false,
      reason: 'ai-stopped',
    });
    // The switch of catalog.label-read (DA2) is on by default; any other stored value is off.
    expect(labelReadStatus({}, true)).toEqual({ ready: true, reason: null });
    expect(labelReadStatus({ 'ai-capability-catalog-label-read': 'off' }, true)).toEqual({
      ready: false,
      reason: 'capability-off',
    });
  });

  it('allows the barcode lookup on only once its licence is cleared', () => {
    const on = new Map([['food-entry-barcode', 'on']]);
    const changed = new Set(['food-entry-barcode']);
    expect(checkFoodData(on, changed, false)).toEqual([
      { path: 'food-entry-barcode', code: 'licence-pending' },
    ]);
    expect(checkFoodData(on, changed, true)).toEqual([]);
    expect(checkFoodData(new Map([['food-entry-barcode', 'off']]), changed, false)).toEqual([]);
  });
});
