import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, MarketContext, Result, Temporal } from '@mondapac/shared-kernel';
import type { StepUpRefusal } from '../../../../platform/authz';
import { CATALOG_PHOTO_STUDIO_STEP_UP } from '../../contracts/step-up';
import { PhotoStudioSettingsChangedAudit } from '../../domain/audit';
import { isActingAsSession } from '../acting-as';
import {
  DEFAULT_STUDIO_SETTINGS,
  type CutoutMode,
  type StudioSettings,
} from '../ports/photo-studio.repository';
import type { PhotoCutoutDependencies } from './photo-cutout-switch';

/** The bounds of the look settings (the CHECKs on the columns). */
export const STUDIO_FILL_PERCENT_MIN = 50;
export const STUDIO_FILL_PERCENT_MAX = 100;
export const STUDIO_STRENGTH_MIN = 0;
export const STUDIO_STRENGTH_MAX = 100;

/** The Market's studio settings as the admin page shows them (Settings › Photo studio). */
export interface PhotoStudioSettingsView {
  readonly enabled: boolean;
  /** `#RRGGBB`, upper case. */
  readonly backgroundHex: string;
  readonly fillPercent: number;
  readonly shadowStrength: number;
  readonly retouchStrength: number;
  /** The invisible mark in every studio size (phase 3g). */
  readonly invisibleMark: boolean;
  /** The cutout switch, read only here (its own section and route change it). */
  readonly cutoutMode: CutoutMode;
  /** The settings version, for the change call; 0 while the defaults are in force. */
  readonly version: number;
  /** When the current version was saved; null while the defaults are in force. */
  readonly changedAt: Temporal.Instant | null;
}

export type PhotoStudioSettingsFailure =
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

/** The body of the change, closed. */
export const PHOTO_STUDIO_SETTINGS_BODY_KEYS = [
  'enabled',
  'backgroundHex',
  'fillPercent',
  'shadowStrength',
  'retouchStrength',
  'invisibleMark',
  'expectedVersion',
] as const;

interface ParsedChange {
  readonly enabled: boolean;
  readonly backgroundHex: string;
  readonly fillPercent: number;
  readonly shadowStrength: number;
  readonly retouchStrength: number;
  readonly invisibleMark: boolean;
  readonly expectedVersion: number;
}

const HEX = /^#[0-9A-Fa-f]{6}$/;

const viewOf = (settings: StudioSettings, changedAt: Temporal.Instant | null) => ({
  enabled: settings.enabled,
  backgroundHex: settings.backgroundHex.toUpperCase(),
  fillPercent: settings.fillPercent,
  shadowStrength: settings.shadowStrength,
  retouchStrength: settings.retouchStrength,
  invisibleMark: settings.invisibleMark,
  cutoutMode: settings.cutoutMode,
  version: settings.version,
  changedAt,
});

async function readView(
  deps: PhotoCutoutDependencies,
  market: MarketContext,
): Promise<PhotoStudioSettingsView> {
  const record = await deps.photoStudio.currentSettingsRecord(market);
  return viewOf(record?.settings ?? DEFAULT_STUDIO_SETTINGS, record?.createdAt ?? null);
}

const isAdmin = (context: CallContext): boolean =>
  context.actor.kind === 'authenticated' && context.actor.population === 'admin';

/** An admin holding the page's key reads the Market's studio settings. */
export async function viewPhotoStudioSettings(
  deps: PhotoCutoutDependencies,
  context: CallContext,
): Promise<Result<PhotoStudioSettingsView, PhotoStudioSettingsFailure>> {
  if (!isAdmin(context)) return err({ code: 'access.denied' });
  return deps.unitOfWork.run<PhotoStudioSettingsView, PhotoStudioSettingsFailure>(
    context.market,
    async () => ok(await readView(deps, context.market)),
    { readOnly: true },
  );
}

function stepUpFailure(refusal: StepUpRefusal): PhotoStudioSettingsFailure {
  if (
    refusal.code === 'second-factor.required' ||
    refusal.code === 'second-factor.enrolment-required'
  ) {
    return { code: refusal.code, actionKey: refusal.actionKey };
  }
  return { code: refusal.code === 'access.unavailable' ? 'access.unavailable' : 'access.denied' };
}

const wholeIn = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;

function parse(body: unknown): Result<ParsedChange, PhotoStudioSettingsFailure> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return err({ code: 'validation.failed', fields: [{ path: '', code: 'type' }] });
  }
  const fields: { path: string; code: string }[] = [];
  for (const key of Object.keys(body).sort()) {
    if (!(PHOTO_STUDIO_SETTINGS_BODY_KEYS as readonly string[]).includes(key)) {
      fields.push({ path: key.slice(0, 64), code: 'unknown-field' });
    }
  }
  const raw = body as Record<string, unknown>;
  const missing = (key: string) => (raw[key] === undefined ? 'required' : 'invalid');
  if (typeof raw.enabled !== 'boolean') fields.push({ path: 'enabled', code: missing('enabled') });
  if (typeof raw.invisibleMark !== 'boolean') {
    fields.push({ path: 'invisibleMark', code: missing('invisibleMark') });
  }
  if (typeof raw.backgroundHex !== 'string' || !HEX.test(raw.backgroundHex)) {
    fields.push({ path: 'backgroundHex', code: missing('backgroundHex') });
  }
  if (!wholeIn(raw.fillPercent, STUDIO_FILL_PERCENT_MIN, STUDIO_FILL_PERCENT_MAX)) {
    fields.push({
      path: 'fillPercent',
      code: raw.fillPercent === undefined ? 'required' : 'range',
    });
  }
  for (const key of ['shadowStrength', 'retouchStrength'] as const) {
    if (!wholeIn(raw[key], STUDIO_STRENGTH_MIN, STUDIO_STRENGTH_MAX)) {
      fields.push({ path: key, code: raw[key] === undefined ? 'required' : 'range' });
    }
  }
  if (!wholeIn(raw.expectedVersion, 0, Number.MAX_SAFE_INTEGER)) {
    fields.push({
      path: 'expectedVersion',
      code: raw.expectedVersion === undefined ? 'required' : 'range',
    });
  }
  if (fields.length > 0) return err({ code: 'validation.failed', fields });
  return ok({
    enabled: raw.enabled as boolean,
    backgroundHex: (raw.backgroundHex as string).toUpperCase(),
    fillPercent: raw.fillPercent as number,
    shadowStrength: raw.shadowStrength as number,
    retouchStrength: raw.retouchStrength as number,
    invisibleMark: raw.invisibleMark as boolean,
    expectedVersion: raw.expectedVersion as number,
  });
}

const snapshot = (settings: StudioSettings) => ({
  version: settings.version,
  enabled: settings.enabled,
  backgroundRgb: Number.parseInt(settings.backgroundHex.slice(1), 16),
  fillPercent: settings.fillPercent,
  shadowStrength: settings.shadowStrength,
  retouchStrength: settings.retouchStrength,
  invisibleMark: settings.invisibleMark,
});

/**
 * An admin holding the protected `catalog.photo-cutout.manage` (the key of the Photo studio page)
 * sets the Market's studio settings (photo studio phase 3a): the studio on or off, the background
 * colour, how much of the square the product fills, the strength of the shadow and the
 * retouch, and the invisible mark (phase 3g). Admin population only, never in an acting-as session. In one read-write unit: a version
 * other than the one seen is `conflict.stale`; the same values change nothing (no row, no audit,
 * no code spent). Switching the studio off with nothing else changed needs no two-step code, so it
 * can be stopped at once; every other change spends the admin's fresh proof
 * (`catalog.photo-studio.change`) before anything is written. The change is the next settings
 * version (the cutout switch is copied) and one audit row. It applies to the photos uploaded from
 * then on; photos already done keep their version until they are processed again.
 */
export async function setPhotoStudioSettings(
  deps: PhotoCutoutDependencies,
  context: CallContext,
  body: unknown,
): Promise<
  Result<PhotoStudioSettingsView & { readonly changed: boolean }, PhotoStudioSettingsFailure>
> {
  const { actor, market } = context;
  if (actor.kind !== 'authenticated' || actor.population !== 'admin' || isActingAsSession(actor)) {
    return err({ code: 'access.denied' });
  }
  const parsed = parse(body);
  if (!parsed.ok) return parsed;
  const change = parsed.value;
  return deps.unitOfWork.run<
    PhotoStudioSettingsView & { readonly changed: boolean },
    PhotoStudioSettingsFailure
  >(market, async () => {
    const record = await deps.photoStudio.currentSettingsRecord(market);
    const before: StudioSettings = record?.settings ?? DEFAULT_STUDIO_SETTINGS;
    if (before.version !== change.expectedVersion) return err({ code: 'conflict.stale' });
    const sameLook =
      before.backgroundHex.toUpperCase() === change.backgroundHex &&
      before.fillPercent === change.fillPercent &&
      before.shadowStrength === change.shadowStrength &&
      before.retouchStrength === change.retouchStrength &&
      before.invisibleMark === change.invisibleMark;
    if (sameLook && before.enabled === change.enabled) {
      return ok({ ...(await readView(deps, market)), changed: false });
    }
    const onlyOff = sameLook && before.enabled && !change.enabled;
    let verifiedAt: Temporal.Instant | undefined;
    if (!onlyOff) {
      const spent = await deps.stepUp.consume(context, CATALOG_PHOTO_STUDIO_STEP_UP);
      if (!spent.ok) return err(stepUpFailure(spent.error));
      verifiedAt = spent.value.verifiedAt;
    }
    const after: StudioSettings = {
      ...before,
      version: before.version + 1,
      enabled: change.enabled,
      backgroundHex: change.backgroundHex,
      fillPercent: change.fillPercent,
      shadowStrength: change.shadowStrength,
      retouchStrength: change.retouchStrength,
      invisibleMark: change.invisibleMark,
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
      PhotoStudioSettingsChangedAudit.entry('market', {
        before: snapshot(before),
        after: { ...snapshot(after), stepUpVerifiedAt: verifiedAt ?? null },
      }),
    );
    return ok({ ...(await readView(deps, market)), changed: true });
  });
}
