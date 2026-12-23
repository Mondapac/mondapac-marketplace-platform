import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { BLOG_POST_EDIT } from '../../contracts/permissions';
import type { BlogDependencies } from '../blog-dependencies';
import type { BlogFailure } from '../failures';
import { runPostChecks } from '../review-flow';
import type { FlowInput, FlowValue } from '../flow-types';

/**
 * `blog.draft-checks`: The automatic checks of a platform post's saved working version, for its
 * writer: the editor's live "Before review" list. The same findings as `blog.run-checks` (the
 * reviewer's), which a writer without the review key cannot call.
 */
export class RunBlogDraftChecks extends UseCase<
  FlowInput<typeof runPostChecks>,
  FlowValue<typeof runPostChecks>,
  BlogFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'blog.draft-checks',
    rule: { kind: 'permissions', allOf: [BLOG_POST_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BlogDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: FlowInput<typeof runPostChecks>) {
    return runPostChecks(this.deps, context, input, { writer: true });
  }
}
