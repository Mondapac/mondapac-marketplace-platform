import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, MarketContext, Result, Temporal } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { StepUpProofConsumer, StepUpRefusal } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_PHOTO_CUTOUT_STEP_UP } from '../../contracts/step-up';
import { PhotoCutoutChangedAudit } from '../../domain/audit';
import { isActingAsSession } from '../acting-as';
import {
  CUTOUT_DAILY_CAP_MAX,
  CUTOUT_DAILY_CAP_MIN,
  CUTOUT_MODES,
  DEFAULT_STUDIO_SETTINGS,
  type CutoutMode,
  type PhotoStudioRepository,
  type StudioSettings,
} from '../ports/photo-studio.repository';

/** The window of the daily cap, as the worker counts it (the last 24 hours). */
const DAY_MS = 24 * 60 * 60 * 1000;

/** The Market's cutout switch as the admin panel shows it (section and banner). */
export interface PhotoCutoutView {
  readonly mode: CutoutMode;
  readonly dailyCap: number;
  /** The studio settings version, for the change call; 0 while the defaults are in force. */
  readonly version: number;
  /** Whether the studio itself is on: without it no photo gets a job, so no cutout runs. */
  readonly studioOn: boolean;
  /** Cutouts the worker started in the last 24 hours. */
  readonly runsLast24h: number;
  /** When the current version was saved; null while the defaults are in force. */
  readonly changedAt: Temporal.Instant | null;
}

export type PhotoCutoutFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'conflict.stale' }
  | {
      readonly code: 'second-factor.required' | 'second-factor.enrolment-required';
      readonly actionKey: string;
    }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    };

export interface PhotoCutoutDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly photoStudio: PhotoStudioRepository;
  readonly audit: AuditWriter;
  readonly stepUp: StepUpProofConsumer;
  readonly clock: Clock;
}

/** The body of the change: `{ mode, dailyCap, expectedVersion }`, closed. */
export const PHOTO_CUTOUT_BODY_KEYS = ['mode', 'dailyCap', 'expectedVersion'] as const;

async function readView(
  deps: PhotoCutoutDependencies,
  market: MarketContext,
): Promise<PhotoCutoutView> {
  const record = await deps.photoStudio.currentSettingsRecord(market);
  const settings = record?.settings ?? DEFAULT_STUDIO_SETTINGS;
  const since = deps.clock.now().subtract({ milliseconds: DAY_MS });
  return {
    mode: settings.cutoutMode,
    dailyCap: settings.cutoutDailyCap,
    version: settings.version,
    studioOn: settings.enabled,
    runsLast24h: await deps.photoStudio.cutoutRunsSince(market, since),
    changedAt: record?.createdAt ?? null,
  };
}

const isAdmin = (context: CallContext): boolean =>
  context.actor.kind === 'authenticated' && context.actor.population === 'admin';

/** Any admin of the Market reads the switch (the red banner is on every admin page). */
export async function viewPhotoCutout(
  deps: PhotoCutoutDependencies,
  context: CallContext,
): Promise<Result<PhotoCutoutView, PhotoCutoutFailure>> {
  if (!isAdmin(context)) return err({ code: 'access.denied' });
  return deps.unitOfWork.run<PhotoCutoutView, PhotoCutoutFailure>(
    context.market,
    async () => ok(await readView(deps, context.market)),
    { readOnly: true },
  );
}

function stepUpFailure(refusal: StepUpRefusal): PhotoCutoutFailure {
  if (
    refusal.code === 'second-factor.required' ||
    refusal.code === 'second-factor.enrolment-required'
  ) {
    return { code: refusal.code, actionKey: refusal.actionKey };
  }
  return { code: refusal.code === 'access.unavailable' ? 'access.unavailable' : 'access.denied' };
}

function parse(
  body: unknown,
): Result<
  { readonly mode: CutoutMode; readonly dailyCap: number; readonly expectedVersion: number },
  PhotoCutoutFailure
> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return err({ code: 'validation.failed', fields: [{ path: '', code: 'type' }] });
  }
  const fields: { path: string; code: string }[] = [];
  for (const key of Object.keys(body).sort()) {
    if (!(PHOTO_CUTOUT_BODY_KEYS as readonly string[]).includes(key)) {
      fields.push({ path: key.slice(0, 64), code: 'unknown-field' });
    }
  }
  const { mode, dailyCap, expectedVersion } = body as Record<string, unknown>;
  if (typeof mode !== 'string' || !(CUTOUT_MODES as readonly string[]).includes(mode)) {
    fields.push({ path: 'mode', code: mode === undefined ? 'required' : 'invalid' });
  }
  if (
    typeof dailyCap !== 'number' ||
    !Number.isSafeInteger(dailyCap) ||
    dailyCap < CUTOUT_DAILY_CAP_MIN ||
    dailyCap > CUTOUT_DAILY_CAP_MAX
  ) {
    fields.push({ path: 'dailyCap', code: dailyCap === undefined ? 'required' : 'range' });
  }
  if (
    typeof expectedVersion !== 'number' ||
    !Number.isSafeInteger(expectedVersion) ||
    expectedVersion < 0
  ) {
    fields.push({
      path: 'expectedVersion',
      code: expectedVersion === undefined ? 'required' : 'range',
    });
  }
  if (fields.length > 0) return err({ code: 'validation.failed', fields });
  return ok({
    mode: mode as CutoutMode,
    dailyCap: dailyCap as number,
    expectedVersion: expectedVersion as number,
  });
}

/**
 * An admin holding the protected `catalog.photo-cutout.manage` sets the Market's cutout mode and
 * daily cap (photo studio phase 2c-1). Admin population only, never in an acting-as session. In
 * one read-write unit: a version other than the one seen is `conflict.stale`; the same values
 * change nothing (no row, no audit, no code spent). Switching off with nothing else changed needs
 * no two-step code, so it can be done at once; every other change spends the admin's fresh proof
 * (`catalog.photo-cutout.change`) before anything is written, and a refusal commits nothing. The
 * change is the next studio settings version (the other settings are copied; the first version
 * starts from the defaults, studio off) and one audit row. The worker reads the switch before each
 * photo, so it applies from the next photo.
 */
export async function setPhotoCutout(
  deps: PhotoCutoutDependencies,
  context: CallContext,
  body: unknown,
): Promise<Result<PhotoCutoutView & { readonly changed: boolean }, PhotoCutoutFailure>> {
  const { actor, market } = context;
  if (actor.kind !== 'authenticated' || actor.population !== 'admin' || isActingAsSession(actor)) {
    return err({ code: 'access.denied' });
  }
  const parsed = parse(body);
  if (!parsed.ok) return parsed;
  const { mode, dailyCap, expectedVersion } = parsed.value;
  return deps.unitOfWork.run<PhotoCutoutView & { readonly changed: boolean }, PhotoCutoutFailure>(
    market,
    async () => {
      const record = await deps.photoStudio.currentSettingsRecord(market);
      const before: StudioSettings = record?.settings ?? DEFAULT_STUDIO_SETTINGS;
      if (before.version !== expectedVersion) return err({ code: 'conflict.stale' });
      if (before.cutoutMode === mode && before.cutoutDailyCap === dailyCap) {
        return ok({ ...(await readView(deps, market)), changed: false });
      }
      const onlyOff =
        before.cutoutMode !== 'off' && mode === 'off' && before.cutoutDailyCap === dailyCap;
      let verifiedAt: Temporal.Instant | undefined;
      if (!onlyOff) {
        const spent = await deps.stepUp.consume(context, CATALOG_PHOTO_CUTOUT_STEP_UP);
        if (!spent.ok) return err(stepUpFailure(spent.error));
        verifiedAt = spent.value.verifiedAt;
      }
      const after: StudioSettings = {
        ...before,
        version: before.version + 1,
        cutoutMode: mode,
        cutoutDailyCap: dailyCap,
      };
      const saved = await deps.photoStudio.appendSettings(
        market,
        after,
        deps.clock.now(),
        actor.accountId,
      );
      if (!saved) return err({ code: 'conflict.stale' });
      await deps.audit.record(
        context,
        PhotoCutoutChangedAudit.entry('market', {
          before: {
            version: before.version,
            mode: before.cutoutMode,
            dailyCap: before.cutoutDailyCap,
          },
          after: {
            version: after.version,
            mode,
            dailyCap,
            stepUpVerifiedAt: verifiedAt ?? null,
          },
        }),
      );
      return ok({ ...(await readView(deps, market)), changed: true });
    },
  );
}
