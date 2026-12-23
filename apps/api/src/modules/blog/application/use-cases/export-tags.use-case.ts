import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { BLOG_POST_READ } from '../../contracts/permissions';
import type { BlogDependencies } from '../blog-dependencies';
import type { BlogFailure } from '../failures';
import { exportTags } from '../tag-flow';
import type { FlowInput, FlowValue } from '../flow-types';

/** `blog.export-tags`: The Tags list as a CSV or XLSX file. Same key as the list. */
export class ExportBlogTags extends UseCase<
  FlowInput<typeof exportTags>,
  FlowValue<typeof exportTags>,
  BlogFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'blog.export-tags',
    rule: { kind: 'permissions', allOf: [BLOG_POST_READ.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: BlogDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: FlowInput<typeof exportTags>) {
    return exportTags(this.deps, context, input);
  }
}
