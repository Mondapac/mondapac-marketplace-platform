import type { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, MarketContext, Result } from '@mondapac/shared-kernel';
import type { ConnectionCheckOutcome } from '../../../platform/connections/connection-probe';
import type { ConnectionStore } from '../../../platform/connections/connection-store';
import type { LiveConnections } from '../../../platform/connections/live-connections';
import type { HostedMarketContexts } from '../../../platform/languages/hosted-market-contexts';
import type { LiveMailSendingSwitch } from '../../../platform/mail/live-mail-sending-switch';
import { SETTINGS_MAIL_SENDING_STEP_UP } from '../contracts/step-up';
import { acceptedValue, findDefinition, MAIL_SENDING_CODE } from '../domain/definitions';
import { FollowedSwitch } from './followed-switch';
import type { SettingsDependencies } from './settings-dependencies';
import {
  changeSettings,
  viewSettings,
  type SettingChangeView,
  type SettingsFailure,
  type SettingView,
} from './settings-flow';

// Settings > Email sending (Connections PR 9): the switch that sends a Market's email through Amazon
// SES, and whether it could. The key itself is a connection (`connections.ts`).

/** The declared connection the switch needs. */
export const MAIL_SENDING_CONNECTION = 'amazon-ses';

/** Keeps {@link LiveMailSendingSwitch} at what the admins stored. */
export class FollowedMailSendingSwitch extends FollowedSwitch {
  constructor(
    deps: Pick<SettingsDependencies, 'unitOfWork' | 'settings'>,
    live: LiveMailSendingSwitch,
    hosted: Pick<HostedMarketContexts, 'all'>,
    logger: Pick<Logger, 'warn'>,
    refreshMs?: number,
  ) {
    super(
      {
        code: MAIL_SENDING_CODE,
        keptMessage: 'settings.mail-sending-switch-kept',
        atStart: () => false,
        publish: (marketId, on) => live.publish(marketId, on),
      },
      deps,
      hosted,
      logger,
      refreshMs,
    );
  }
}

export interface MailSendingDependencies {
  readonly settings: SettingsDependencies;
  readonly store: Pick<ConnectionStore, 'find' | 'checks'>;
  readonly live: Pick<LiveConnections, 'stateOf' | 'refresh'>;
  /** Whether this server knows its Amazon SES account, topic and configuration set. */
  readonly isServerReady: boolean;
  readonly followed: (market: MarketContext) => Promise<void>;
}

/** What is still missing before the switch can go on; null: nothing. */
export type MailSendingGap = 'server' | 'key' | 'key-not-working';

export interface MailSendingView {
  readonly setting: SettingView;
  readonly missing: MailSendingGap | null;
}

export type MailSendingFailure =
  | SettingsFailure
  | { readonly code: 'settings.mail-sending-not-ready'; readonly missing: MailSendingGap };

/** The last test of the key in force counts, whenever it was. */
async function gapOf(
  deps: MailSendingDependencies,
  market: MarketContext,
): Promise<Result<MailSendingGap | null, SettingsFailure>> {
  if (!deps.isServerReady) return ok('server');
  await deps.live.refresh();
  if (deps.live.stateOf(market.marketId, MAIL_SENDING_CONNECTION).source === 'none') {
    return ok('key');
  }
  const tested = await deps.settings.unitOfWork.run(
    market,
    async () => {
      const id = (await deps.store.find(market, MAIL_SENDING_CONNECTION))?.currentValueId ?? null;
      const checks = id === null ? [] : await deps.store.checks(market, [id]);
      return ok<ConnectionCheckOutcome | null>(
        checks.find(({ valueId }) => valueId === id)?.outcome ?? null,
      );
    },
    { readOnly: true },
  );
  if (!tested.ok) return tested;
  return ok(tested.value === 'working' ? null : 'key-not-working');
}

export async function viewMailSending(
  deps: MailSendingDependencies,
  context: CallContext,
): Promise<Result<MailSendingView, SettingsFailure>> {
  const read = await viewSettings(deps.settings, context, [MAIL_SENDING_CODE]);
  if (!read.ok) return read;
  const missing = await gapOf(deps, context.market);
  if (!missing.ok) return missing;
  const definition = findDefinition(MAIL_SENDING_CODE)!;
  const setting = read.value[0]!;
  // A stored value the definition does not allow is never acted on: show the safe one.
  const value = acceptedValue(definition, setting.value) ?? definition.safeValue;
  return ok({ setting: { ...setting, value }, missing: missing.value });
}

const turnsOn = (changes: unknown): boolean =>
  Array.isArray(changes) &&
  changes.some((change: unknown) => (change as { value?: unknown } | null)?.value !== 'off');

/** Switching it off always goes ahead; on only while a mail could really be sent. */
export async function changeMailSending(
  deps: MailSendingDependencies,
  context: CallContext,
  input: { readonly changes?: unknown; readonly note?: unknown },
): Promise<Result<readonly SettingChangeView[], MailSendingFailure>> {
  if (turnsOn(input?.changes)) {
    const missing = await gapOf(deps, context.market);
    if (!missing.ok) return missing;
    if (missing.value !== null) {
      return err({ code: 'settings.mail-sending-not-ready', missing: missing.value });
    }
  }
  const result = await changeSettings(deps.settings, context, [MAIL_SENDING_CODE], input ?? {}, {
    action: SETTINGS_MAIL_SENDING_STEP_UP,
  });
  if (result.ok) await deps.followed(context.market);
  return result;
}
