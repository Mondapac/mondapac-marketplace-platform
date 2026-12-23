import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { BLOG_POST_READ } from '../../contracts/permissions';
import {
  startPostPreview,
  type PostPreviewDependencies,
  type StartedPostPreview,
  type StartPostPreviewFailure,
} from '../preview-flow';

/**
 * `blog.start-post-preview`: an admin who may read posts makes a one-time, 15-minute link to see
 * one version of a post (its open version, its live version, or one by id) on the buyer site, in a
 * new tab of the editor (blog upgrade PR 4.5). Audited; the token is never stored or logged.
 */
export class StartBlogPostPreview extends UseCase<
  { readonly post: unknown; readonly body: unknown },
  StartedPostPreview,
  StartPostPreviewFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'blog.start-post-preview',
    rule: { kind: 'permissions', allOf: [BLOG_POST_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PostPreviewDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: { readonly post: unknown; readonly body: unknown },
  ) {
    return startPostPreview(this.deps, context, input);
  }
}
