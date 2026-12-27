import { err, ok, parseMinorUnits } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import { auditCode, FirstOrderSettingsChanged } from '../domain/audit';
import { adminAccountId } from './caller';
import type { PromotionsFailure } from './failures';
import { activeSettings, isStillActive } from './market-switch';
import { platformDiscountsWait, type PlatformDiscountsWait } from './platform-discounts';
import type { FirstOrderSettings, PromotionsSettings } from './ports/promotions-policy';
import type { PromotionsDependencies } from './promotions-dependencies';
import { auditMoney, locked, spendPlatformFundingProof } from './shared';

// The first-order discount of the Market (free delivery has its own flow, free-delivery-flow.ts).
// It is platform money, so it is admin-only, refused in an acting-as session and audited; a
// monthly budget above the Market's threshold needs a fresh two-step code like any platform budget.

export interface FirstOrderView {
  readonly settings: FirstOrderSettings | null;
  /** `stored`: an admin edited it; `config`: the Market's defaults; `none`: off, nothing configured. */
  readonly source: 'stored' | 'config' | 'none';
  readonly currency: string;
  /** See {@link platformDiscountsWait}. */
  readonly waitingFor: PlatformDiscountsWait | null;
}

const OFF: FirstOrderSettings = {
  enabled: false,
  kind: 'FIXED',
  percentBps: null,
  amountMinor: null,
  capMinor: null,
  minSpendMinor: 0n,
  monthlyBudgetMinor: 0n,
};

/** The first-order discount in force: the stored settings, else the Market's defaults, else none. */
export async function effectiveFirstOrder(
  deps: PromotionsDependencies,
  context: CallContext,
  settings: PromotionsSettings,
): Promise<{
  readonly settings: FirstOrderSettings | null;
  readonly source: FirstOrderView['source'];
}> {
  const stored = await deps.firstOrder.find(context.market);
  if (stored !== null) return { settings: stored, source: 'stored' };
  return settings.firstOrderDefaults === null
    ? { settings: null, source: 'none' }
    : { settings: settings.firstOrderDefaults, source: 'config' };
}

export async function viewFirstOrder(
  deps: PromotionsDependencies,
  context: CallContext,
): Promise<Result<FirstOrderView, PromotionsFailure>> {
  if (adminAccountId(context) === null) return err({ code: 'access.denied' });
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  return deps.unitOfWork.run<FirstOrderView, PromotionsFailure>(
    context.market,
    async () => {
      const found = await effectiveFirstOrder(deps, context, switched.value);
      return ok({
        ...found,
        currency: switched.value.currency,
        waitingFor: platformDiscountsWait(switched.value, 'platform-discounts'),
      });
    },
    { readOnly: true },
  );
}

interface FirstOrderInput {
  readonly enabled?: unknown;
  readonly kind?: unknown;
  readonly percentBps?: unknown;
  readonly amountMinor?: unknown;
  readonly capMinor?: unknown;
  readonly minSpendMinor?: unknown;
  readonly monthlyBudgetMinor?: unknown;
}

function parseFirstOrder(
  input: FirstOrderInput,
): Result<FirstOrderSettings, readonly { path: string; code: string }[]> {
  const issues: { path: string; code: string }[] = [];
  if (typeof input?.enabled !== 'boolean') issues.push({ path: 'enabled', code: 'value' });
  const kind = input?.kind;
  if (kind !== 'PERCENT' && kind !== 'FIXED') issues.push({ path: 'kind', code: 'value' });
  const money = (raw: unknown, path: string, min: bigint, required: boolean): bigint | null => {
    if (raw === undefined || raw === null) {
      if (required) issues.push({ path, code: 'required' });
      return null;
    }
    const parsed = parseMinorUnits(raw);
    if (!parsed.ok || parsed.value < min) {
      issues.push({ path, code: 'value' });
      return null;
    }
    return parsed.value;
  };
  let percentBps: number | null = null;
  let amountMinor: bigint | null = null;
  if (kind === 'PERCENT') {
    const bps = input?.percentBps;
    if (typeof bps !== 'number' || !Number.isInteger(bps) || bps < 1 || bps > 10000) {
      issues.push({ path: 'percentBps', code: 'value' });
    } else {
      percentBps = bps;
    }
    if (input?.amountMinor !== undefined && input.amountMinor !== null) {
      issues.push({ path: 'amountMinor', code: 'not-allowed' });
    }
  } else if (kind === 'FIXED') {
    amountMinor = money(input?.amountMinor, 'amountMinor', 1n, true);
    if (input?.percentBps !== undefined && input.percentBps !== null) {
      issues.push({ path: 'percentBps', code: 'not-allowed' });
    }
  }
  const capMinor = money(input?.capMinor, 'capMinor', 1n, false);
  const minSpendMinor = money(input?.minSpendMinor, 'minSpendMinor', 0n, true);
  const monthlyBudgetMinor = money(input?.monthlyBudgetMinor, 'monthlyBudgetMinor', 0n, true);
  if (
    issues.length > 0 ||
    typeof input.enabled !== 'boolean' ||
    (kind !== 'PERCENT' && kind !== 'FIXED')
  ) {
    return err(issues);
  }
  return ok({
    enabled: input.enabled,
    kind,
    percentBps,
    amountMinor,
    capMinor,
    minSpendMinor: minSpendMinor ?? 0n,
    monthlyBudgetMinor: monthlyBudgetMinor ?? 0n,
  });
}

const firstOrderAudit = (s: FirstOrderSettings, currency: string) => ({
  enabled: s.enabled,
  kind: auditCode(s.kind),
  percentBps: s.percentBps,
  amount: auditMoney(s.amountMinor, currency),
  cap: auditMoney(s.capMinor, currency),
  minSpend: auditMoney(s.minSpendMinor, currency),
  monthlyBudget: auditMoney(s.monthlyBudgetMinor, currency),
});

export async function setFirstOrder(
  deps: PromotionsDependencies,
  context: CallContext,
  input: FirstOrderInput,
): Promise<Result<FirstOrderView, PromotionsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const settings = switched.value;
  const parsed = parseFirstOrder(input);
  if (!parsed.ok) return err({ code: 'validation.failed', fields: parsed.error });
  const next = parsed.value;
  const now = deps.clock.now();

  return deps.unitOfWork.run<FirstOrderView, PromotionsFailure>(context.market, async () => {
    if (!(await isStillActive(deps, context))) return err({ code: 'promotions.disabled' });
    // Read with the row locked, so two changes of the settings cannot both pass on a stale budget.
    const lock = await locked(() => deps.firstOrder.findForUpdate(context.market));
    if (!lock.ok) return lock;
    const stored = lock.value;
    const before: { readonly settings: FirstOrderSettings | null } =
      stored !== null ? { settings: stored } : await effectiveFirstOrder(deps, context, settings);
    const was = before.settings ?? OFF;
    let proof: { sessionId: Id<'Session'>; verifiedAt: Temporal.Instant } | null = null;
    // The monthly budget is platform money: a larger one above the threshold needs a fresh code,
    // and so does switching a discount back on that carries a budget above it.
    if (
      next.monthlyBudgetMinor > settings.rules.platformBudgetStepUpMinor &&
      (next.monthlyBudgetMinor > was.monthlyBudgetMinor || (next.enabled && !was.enabled))
    ) {
      const spent = await spendPlatformFundingProof(deps, context);
      if (!spent.ok) return spent;
      proof = spent.value;
    }
    await deps.firstOrder.save(context.market, next, now, adminId);
    await deps.audit.record(
      context,
      FirstOrderSettingsChanged.entry('first-order-settings', {
        before: firstOrderAudit(was, settings.currency),
        after: {
          ...firstOrderAudit(next, settings.currency),
          stepUpSessionId: proof?.sessionId ?? null,
          stepUpVerifiedAt: proof?.verifiedAt ?? null,
        },
      }),
    );
    return ok({
      settings: next,
      source: 'stored',
      currency: settings.currency,
      waitingFor: platformDiscountsWait(settings, 'platform-discounts'),
    });
  });
}
