import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import { StorefrontPopupSettingsChanged } from '../../domain/audit';
import type { Problems } from '../../domain/fields';
import {
  DEFAULT_POPUP_SETTINGS,
  parsePopupRules,
  samePopupSettings,
  type PopupSettings,
} from '../../domain/popup-settings';
import { adminOf } from '../page-flow';
import type { PopupSettingsDependencies } from '../storefront-dependencies';
import { closedInput, expectedVersionOf } from '../versioned-input';

// The popup settings of a Market (popup upgrade PR 2.4). There is no draft: a change reaches buyers
// within a minute (the public answer is cached that long). Every change appends a version and is
// audited with its values. The switch is not part of the save: turning popups off is a stop, open
// to whoever may pause a popup, and turning them on needs the approve key, so each is its own
// command. Turning off never asks for a version: a stop is not refused because someone else saved.

const logger = new Logger('StorefrontPopupSettings');
/** Turning off tries again when another change took the next version meanwhile. */
const TURN_OFF_TRIES = 3;

export type PopupSettingsFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'validation.failed'; readonly fields: Problems }
  /** Another admin changed the settings since this screen was loaded. */
  | { readonly code: 'storefront.conflict' };

export interface PopupSettingsView extends PopupSettings {
  /** The newest version (0 before the first one); send it back as `expectedVersion`. */
  readonly version: number;
  readonly changedAt: Temporal.Instant | null;
}

type Answer = Result<PopupSettingsView, PopupSettingsFailure>;

const failed = (error: unknown, msg: string, context: CallContext) => {
  logger.error({
    msg,
    error: error instanceof Error ? error.name : 'unknown',
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  return err({ code: 'access.unavailable' } as const);
};

export async function viewPopupSettings(
  deps: PopupSettingsDependencies,
  context: CallContext,
): Promise<Answer> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  try {
    return await deps.unitOfWork.run<PopupSettingsView, PopupSettingsFailure>(
      context.market,
      async () => {
        const record = await deps.popupSettings.latest(context.market);
        return ok({
          ...(record?.settings ?? DEFAULT_POPUP_SETTINGS),
          version: record?.version ?? 0,
          changedAt: record?.changedAt ?? null,
        });
      },
      { readOnly: true },
    );
  } catch (error) {
    return failed(error, 'storefront.popup-settings-view.failed', context);
  }
}

/** Appends the changed settings. `expected` null: whatever the newest version is. */
async function change(
  deps: PopupSettingsDependencies,
  context: CallContext,
  expected: number | null,
  patch: Partial<PopupSettings>,
): Promise<Answer> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const now = deps.clock.now();
  try {
    return await deps.unitOfWork.run<PopupSettingsView, PopupSettingsFailure>(
      context.market,
      async () => {
        const record = await deps.popupSettings.latest(context.market);
        const version = record?.version ?? 0;
        if (expected !== null && version !== expected) return err({ code: 'storefront.conflict' });
        const before = record?.settings ?? DEFAULT_POPUP_SETTINGS;
        const after: PopupSettings = { ...before, ...patch };
        if (samePopupSettings(before, after)) {
          return ok({ ...before, version, changedAt: record?.changedAt ?? null });
        }
        const next = { version: version + 1, settings: after, changedAt: now };
        const appended = await deps.popupSettings.append(context.market, {
          ...next,
          changedBy: admin.accountId,
        });
        if (!appended) return err({ code: 'storefront.conflict' });
        await deps.audit.record(
          context,
          StorefrontPopupSettingsChanged.entry('popup-settings', {
            before: { version, ...before },
            after: { version: next.version, ...after },
          }),
        );
        return ok({ ...after, version: next.version, changedAt: now });
      },
    );
  } catch (error) {
    return failed(error, 'storefront.popup-settings-change.failed', context);
  }
}

/** Saves the rest and the cart rule: `{ expectedVersion, restDays, holdWithCart }`. */
export async function savePopupRules(
  deps: PopupSettingsDependencies,
  context: CallContext,
  input: unknown,
): Promise<Answer> {
  const closed = closedInput(input, ['expectedVersion', 'restDays', 'holdWithCart']);
  if (Array.isArray(closed)) return err({ code: 'validation.failed', fields: closed });
  const { expectedVersion, ...rest } = closed;
  const fields: Problems = [];
  const expected = expectedVersionOf(fields, expectedVersion);
  const rules = parsePopupRules(fields, rest);
  if (expected === null || rules === null) return err({ code: 'validation.failed', fields });
  return change(deps, context, expected, rules);
}

/** Buyers see popups again: `{ expectedVersion }`. */
export async function turnPopupsOn(
  deps: PopupSettingsDependencies,
  context: CallContext,
  input: unknown,
): Promise<Answer> {
  const closed = closedInput(input, ['expectedVersion']);
  if (Array.isArray(closed)) return err({ code: 'validation.failed', fields: closed });
  const fields: Problems = [];
  const expected = expectedVersionOf(fields, closed['expectedVersion']);
  if (expected === null) return err({ code: 'validation.failed', fields });
  return change(deps, context, expected, { enabled: true });
}

/** No popup shows on the buyer site; the popups themselves do not change. */
export async function turnPopupsOff(
  deps: PopupSettingsDependencies,
  context: CallContext,
): Promise<Answer> {
  let answer = await change(deps, context, null, { enabled: false });
  for (let tries = 1; tries < TURN_OFF_TRIES; tries += 1) {
    if (answer.ok || answer.error.code !== 'storefront.conflict') break;
    answer = await change(deps, context, null, { enabled: false });
  }
  return answer;
}
