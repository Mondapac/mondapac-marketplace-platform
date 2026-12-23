import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  redeemPostPreview,
  type PostPreviewDependencies,
  type PostPreviewRead,
} from '../preview-flow';

/**
 * `blog.redeem-post-preview`: the buyer site's server spends a post preview link and reads the
 * version it was made for (rule `anonymous`: the token is the only credential, and it is spent by
 * this first read; blog upgrade PR 4.5).
 */
export class RedeemBlogPostPreview extends UseCase<
  { readonly token?: unknown; readonly locale?: unknown },
  PostPreviewRead,
  { readonly code: 'blog.preview-invalid' } | { readonly code: 'blog.unavailable' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'blog.redeem-post-preview',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PostPreviewDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly token?: unknown; readonly locale?: unknown },
  ) {
    return redeemPostPreview(this.deps, context, input);
  }
}
