import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, IdGenerator, Result, Temporal } from '@mondapac/shared-kernel';
import type { StepUpRefusal } from '../../../../platform/authz';
import { CATALOG_PHOTO_STUDIO_REPROCESS_STEP_UP } from '../../contracts/step-up';
import { PhotoStudioReprocessStartedAudit } from '../../domain/audit';
import { isActingAsSession } from '../acting-as';
import { DEFAULT_STUDIO_SETTINGS, type CutoutMode } from '../ports/photo-studio.repository';
import type { PhotoCutoutDependencies } from './photo-cutout-switch';
import { currentWork, queueStudioReprocess } from './studio-reprocess';

/** The most photos one press of Re-process all queues; the button is pressed again for the rest. */
export const STUDIO_REPROCESS_PRESS_MAX = 5000;

/**
 * The rough time one photo takes on the photo worker (one worker, one photo at a time), for the
 * confirm dialog's estimate: the studio steps alone take about 1 to 3 seconds; with the CPU cutout
 * about 25 (phase 2e measurement, median 23 s).
 */
export const STUDIO_SECONDS_PER_PHOTO: Readonly<Record<CutoutMode, number>> = Object.freeze({
  off: 3,
  'local-cpu': 25,
});

export interface PhotoStudioReprocessDependencies extends PhotoCutoutDependencies {
  readonly ids: IdGenerator;
}

/** What the confirm dialog shows before Re-process all. */
export interface PhotoStudioReprocessView {
  /** The studio is on: Re-process all is offered only then. */
  readonly studioEnabled: boolean;
  /** The settings version the photos would be processed with (the start's `expectedVersion`). */
  readonly version: number;
  /** Clean photos with no job at this version yet. */
  readonly waiting: number;
  /** Of them, photos uploaded before the studio (made from their `large` picture). */
  readonly legacy: number;
  readonly cutoutMode: CutoutMode;
  /** The most photos one press queues. */
  readonly pressMax: number;
  /** The rough time the worker needs for the photos one press queues, in seconds. */
  readonly estimateSeconds: number;
}

/** What one press did. */
export interface PhotoStudioReprocessStarted {
  readonly version: number;
  readonly queued: number;
  readonly legacy: number;
  /** Photos still waiting after this press (press again for them). */
  readonly remaining: number;
}

export type PhotoStudioReprocessFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'conflict.stale' }
  | { readonly code: 'studio.off' }
  | {
      readonly code: 'second-factor.required' | 'second-factor.enrolment-required';
      readonly actionKey: string;
    }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    };

/** The body of the start, closed. */
export const PHOTO_STUDIO_REPROCESS_BODY_KEYS = ['expectedVersion'] as const;

const isAdmin = (context: CallContext): boolean =>
  context.actor.kind === 'authenticated' && context.actor.population === 'admin';

function stepUpFailure(refusal: StepUpRefusal): PhotoStudioReprocessFailure {
  if (
    refusal.code === 'second-factor.required' ||
    refusal.code === 'second-factor.enrolment-required'
  ) {
    return { code: refusal.code, actionKey: refusal.actionKey };
  }
  return { code: refusal.code === 'access.unavailable' ? 'access.unavailable' : 'access.denied' };
}

/** The view; `legacy` false skips the legacy count (the start never shows it, Hassan). */
async function readView(
  deps: PhotoStudioReprocessDependencies,
  context: CallContext,
  { legacy = true }: { readonly legacy?: boolean } = {},
): Promise<PhotoStudioReprocessView> {
  const { market } = context;
  const settings = (await deps.photoStudio.currentSettings(market)) ?? DEFAULT_STUDIO_SETTINGS;
  const counted = settings.enabled
    ? await deps.photoStudio.countReprocessCandidates(market, currentWork(settings.version), {
        legacy,
      })
    : { photos: 0, legacy: 0 };
  return {
    studioEnabled: settings.enabled,
    version: settings.version,
    waiting: counted.photos,
    legacy: counted.legacy ?? 0,
    cutoutMode: settings.cutoutMode,
    pressMax: STUDIO_REPROCESS_PRESS_MAX,
    estimateSeconds:
      Math.min(counted.photos, STUDIO_REPROCESS_PRESS_MAX) *
      STUDIO_SECONDS_PER_PHOTO[settings.cutoutMode],
  };
}

/** An admin holding the page's key reads what Re-process all would do. */
export async function viewPhotoStudioReprocess(
  deps: PhotoStudioReprocessDependencies,
  context: CallContext,
): Promise<Result<PhotoStudioReprocessView, PhotoStudioReprocessFailure>> {
  if (!isAdmin(context)) return err({ code: 'access.denied' });
  return deps.unitOfWork.run<PhotoStudioReprocessView, PhotoStudioReprocessFailure>(
    context.market,
    async () => ok(await readView(deps, context)),
    { readOnly: true },
  );
}

function parse(body: unknown): Result<number, PhotoStudioReprocessFailure> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return err({ code: 'validation.failed', fields: [{ path: '', code: 'type' }] });
  }
  const fields: { path: string; code: string }[] = [];
  for (const key of Object.keys(body).sort()) {
    if (!(PHOTO_STUDIO_REPROCESS_BODY_KEYS as readonly string[]).includes(key)) {
      fields.push({ path: key.slice(0, 64), code: 'unknown-field' });
    }
  }
  const raw = (body as Record<string, unknown>).expectedVersion;
  if (typeof raw !== 'number' || !Number.isSafeInteger(raw) || raw < 1) {
    fields.push({ path: 'expectedVersion', code: raw === undefined ? 'required' : 'range' });
  }
  if (fields.length > 0) return err({ code: 'validation.failed', fields });
  return ok(raw as number);
}

/**
 * Re-process all (photo studio phase 3b), pressed by an admin holding the protected
 * `catalog.photo-cutout.manage` (the Photo studio page's key); admin population only, never in an
 * acting-as session. The admin confirms the settings version the dialog showed
 * (`expectedVersion`; another version is `conflict.stale`, so a change saved meanwhile is seen
 * first). With the studio off it is `studio.off`. When no photo waits it answers at once, asks no
 * code and writes nothing. Otherwise, in one unit, it spends the admin's fresh two-step code
 * (`catalog.photo-studio.reprocess`) and writes the audit row; then it queues up to
 * {@link STUDIO_REPROCESS_PRESS_MAX} photos at the lowest queue priority, in pages of 200 (the
 * routine of the operator command). Photos left are queued by pressing again (or by the command).
 * No file is read: the photo worker does the work.
 */
export async function startPhotoStudioReprocess(
  deps: PhotoStudioReprocessDependencies,
  context: CallContext,
  body: unknown,
): Promise<Result<PhotoStudioReprocessStarted, PhotoStudioReprocessFailure>> {
  const { actor, market } = context;
  if (actor.kind !== 'authenticated' || actor.population !== 'admin' || isActingAsSession(actor)) {
    return err({ code: 'access.denied' });
  }
  const parsed = parse(body);
  if (!parsed.ok) return parsed;
  const expectedVersion = parsed.value;
  // A read-only look first (Hassan): a refused press, or one with nothing waiting, opens no
  // read-write unit. The unit below checks again before it spends the code.
  const looked = await deps.unitOfWork.run<PhotoStudioReprocessView, PhotoStudioReprocessFailure>(
    market,
    async () => {
      const view = await readView(deps, context, { legacy: false });
      if (!view.studioEnabled) return err({ code: 'studio.off' });
      if (view.version !== expectedVersion) return err({ code: 'conflict.stale' });
      return ok(view);
    },
    { readOnly: true },
  );
  if (!looked.ok) return looked;
  if (looked.value.waiting === 0) {
    return ok({ version: looked.value.version, queued: 0, legacy: 0, remaining: 0 });
  }
  const checked = await deps.unitOfWork.run<
    { readonly view: PhotoStudioReprocessView; readonly verifiedAt: Temporal.Instant | null },
    PhotoStudioReprocessFailure
  >(market, async () => {
    const view = await readView(deps, context, { legacy: false });
    if (!view.studioEnabled) return err({ code: 'studio.off' });
    if (view.version !== expectedVersion) return err({ code: 'conflict.stale' });
    if (view.waiting === 0) return ok({ view, verifiedAt: null });
    const spent = await deps.stepUp.consume(context, CATALOG_PHOTO_STUDIO_REPROCESS_STEP_UP);
    if (!spent.ok) return err(stepUpFailure(spent.error));
    await deps.audit.record(
      context,
      PhotoStudioReprocessStartedAudit.entry('market', {
        before: { version: view.version, waiting: view.waiting },
        after: {
          version: view.version,
          requested: Math.min(view.waiting, STUDIO_REPROCESS_PRESS_MAX),
          stepUpVerifiedAt: spent.value.verifiedAt,
        },
      }),
    );
    return ok({ view, verifiedAt: spent.value.verifiedAt });
  });
  if (!checked.ok) return checked;
  const { view, verifiedAt } = checked.value;
  if (verifiedAt === null) return ok({ version: view.version, queued: 0, legacy: 0, remaining: 0 });
  const run = await queueStudioReprocess(deps, market, view.version, STUDIO_REPROCESS_PRESS_MAX);
  if (!run.ok) return err({ code: 'access.unavailable' });
  return ok({
    version: view.version,
    queued: run.value.queued,
    legacy: run.value.legacy,
    remaining: run.value.remaining,
  });
}
