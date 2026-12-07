import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type UseCaseGate } from '../../../../platform/authz';
import { type ContentInput, view } from '../content-access';
import {
  scanBlockedContent,
  type BlockedContentScanDependencies,
  type ScanFailure,
  type ScanResult,
} from '../blocked-content-scan';

/**
 * `settings.scan-blocked-content`: the records that already hold a word of the live list, one page
 * of one source at a time (read only; the same key as the page's other reads).
 */
export class ScanBlockedContent extends UseCase<ContentInput, ScanResult, ScanFailure> {
  constructor(
    gate: UseCaseGate,
    private readonly deps: BlockedContentScanDependencies,
  ) {
    super(gate);
  }
  static override readonly access = view('settings.scan-blocked-content');
  protected handle(context: CallContext, input: ContentInput) {
    return scanBlockedContent(this.deps, context, input);
  }
}
