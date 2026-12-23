import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { STOREFRONT_PAGE_READ } from '../../contracts/permissions';
import {
  startPagePreview,
  type PagePreviewDependencies,
  type StartedPagePreview,
  type StartPagePreviewFailure,
} from '../page-preview-flow';

/**
 * `storefront.start-page-preview`: an admin who may read pages makes a one-time, 15-minute link
 * to see one version of a page (its draft or its published version) on the buyer site, in the
 * editor's Preview window (page editor PR 1.1). Audited; the token is never stored or logged.
 */
export class StartStorefrontPagePreview extends UseCase<
  { readonly page: unknown; readonly body: unknown },
  StartedPagePreview,
  StartPagePreviewFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'storefront.start-page-preview',
    rule: { kind: 'permissions', allOf: [STOREFRONT_PAGE_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PagePreviewDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly page: unknown; readonly body: unknown },
  ) {
    return startPagePreview(this.deps, context, input);
  }
}

export type { StartedPagePreview };
