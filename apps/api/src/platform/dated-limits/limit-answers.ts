import type { LimitHistoryRow, LimitsView } from './limit-flow';

// The JSON of the limits, the same for every module, so one panel component draws them all. Amounts are
// strings of digits; instants are ISO 8601 in UTC.

/** The HTTP status of each refusal of a limit, for the status map of the module's routes. */
export const LIMIT_STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'second-factor.required': 403,
  'second-factor.enrolment-required': 403,
  'limit.not-found': 404,
  'conflict.stale': 409,
  'limit.pending': 409,
  'limit.started': 409,
  'limit.second-admin-required': 409,
  'limit.second-admin-waiting': 409,
  'limit.second-admin-missing': 409,
});

export const limitsBody = <S extends string>({ currency, limits }: LimitsView<S>) => ({
  currency,
  limits: limits.map(({ definition, amount, since, followsId, pending }) => ({
    setting: definition.setting,
    unit: definition.unit,
    amount: amount.toString(),
    min: definition.min.toString(),
    max: definition.max.toString(),
    waits: definition.waits,
    secondAdmin: definition.secondAdmin,
    since: since?.toString() ?? null,
    followsId,
    pending:
      pending === null
        ? null
        : {
            ...pending,
            amount: pending.amount.toString(),
            requestedAt: pending.requestedAt.toString(),
            startsAt: pending.startsAt?.toString() ?? null,
          },
  })),
});

export const limitHistoryBody = <S extends string>(rows: readonly LimitHistoryRow<S>[]) => ({
  changes: rows.map(({ version, before, requestedBy, approvedBy, cancelledBy }) => ({
    id: version.id,
    setting: version.setting,
    before: before?.toString() ?? null,
    amount: version.amount.toString(),
    reason: version.reason,
    requestedAt: version.requestedAt.toString(),
    requestedBy,
    needsApproval: version.needsApproval,
    approvedAt: version.approvedAt?.toString() ?? null,
    approvedBy,
    startsAt: version.startsAt?.toString() ?? null,
    cancelledAt: version.cancelledAt?.toString() ?? null,
    cancelledBy,
    cancelReason: version.cancelReason,
  })),
});
