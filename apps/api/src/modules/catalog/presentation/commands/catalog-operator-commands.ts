import type { OperatorCommand } from '../../../../platform/operator/operator-command';
import { ReprocessImageFormats } from '../../application/use-cases/reprocess-image-formats.use-case';
import { ReprocessPhotoStudio } from '../../application/use-cases/reprocess-photo-studio.use-case';

/**
 * Catalog's operator routine, run by the platform's operator runner as the Market's `SYSTEM`
 * actor after the operator line is written (platform-audit 9.2). Each reaches one use case with the
 * `system` rule. The body holds counts only.
 */
export const CATALOG_OPERATOR_COMMANDS: readonly OperatorCommand[] = Object.freeze([
  {
    name: 'reprocess-image-formats',
    flags: [],
    async run(app, context) {
      const result = await app.get(ReprocessImageFormats).execute(context, {});
      return result.ok
        ? {
            // Done only when nothing was left: a photo that failed is for a second run.
            done: result.value.failed === 0,
            body: {
              outcome: result.value.failed === 0 ? 'complete' : 'incomplete',
              scanned: result.value.scanned,
              completed: result.value.completed,
              failed: result.value.failed,
            },
          }
        : { done: false, body: { outcome: result.error.code } };
    },
  },
  {
    // Photo studio phase 3b: Re-process all, a batch at a time (`--batch`, 1 to 50000 photos).
    // Done when no photo is left to queue; run again to go on from where it stopped.
    name: 'reprocess-photo-studio',
    flags: ['batch'],
    async run(app, context, values) {
      const batch = /^[0-9]{1,6}$/.test(values['batch'] ?? '') ? Number(values['batch']) : NaN;
      const result = await app.get(ReprocessPhotoStudio).execute(context, { batch });
      return result.ok
        ? {
            done: result.value.remaining === 0,
            body: {
              outcome: result.value.remaining === 0 ? 'complete' : 'incomplete',
              settingsVersion: result.value.settingsVersion,
              queued: result.value.queued,
              legacy: result.value.legacy,
              remaining: result.value.remaining,
            },
          }
        : { done: false, body: { outcome: result.error.code } };
    },
  },
]);

export const CATALOG_OPERATOR_USAGE = [
  'usage: operator reprocess-image-formats --market <id>',
  '       operator reprocess-photo-studio --market <id> --batch <photos>',
].join('\n');
