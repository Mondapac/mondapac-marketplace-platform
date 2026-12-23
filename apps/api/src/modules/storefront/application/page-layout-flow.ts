import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import { StorefrontPageLayoutDeleted, StorefrontPageLayoutSaved } from '../domain/audit';
import { at, closedObject, problem, text, type Problems } from '../domain/fields';
import { readContent, sectionCount, storedLayout } from '../domain/layout';
import { placementCount, storedPlacements } from '../domain/placements';
import { TEMPLATES, templateOf } from '../domain/templates';
import { adminOf, pageRefOf, type PageFailure } from './page-flow';
import { MAX_SAVED_PAGE_LAYOUTS, type SavedPageLayout } from './ports/page-layout.repository';
import type { StorefrontDependencies } from './storefront-dependencies';

// Saved page layouts (page editor design v5 section 7, PR 3.1): "Save as layout" keeps a dynamic
// page's structure (template, modules, sections) so any editor can start a page from it in "New
// page". A saved layout never changes; it can be deleted. Pages made from it hold their own copy.

export const LAYOUT_NAME_MAX = 80;

export interface PageLayoutView {
  readonly id: Id<'StorefrontPageLayout'>;
  readonly name: string;
  readonly templateKey: string;
  readonly moduleCount: number;
  readonly sectionCount: number;
  readonly createdAt: Temporal.Instant;
}

export type PageLayoutFailure = PageFailure | { readonly code: 'storefront.page-layout-not-found' };

export interface PageLayoutDependencies extends StorefrontDependencies {
  readonly layouts: NonNullable<StorefrontDependencies['layouts']>;
}

function viewOf(saved: SavedPageLayout): PageLayoutView | null {
  const template = TEMPLATES.get(saved.templateKey);
  // A layout of a template the code no longer offers is left out of the list.
  if (template === undefined || template.scope !== 'dynamic') return null;
  const content = readContent(template, saved, false);
  return {
    id: saved.id,
    name: saved.name,
    templateKey: saved.templateKey,
    moduleCount: placementCount(content.placements),
    sectionCount:
      content.layout === null ? placementCount(content.placements) : sectionCount(content.layout),
    createdAt: saved.createdAt,
  };
}

/** The saved layouts of the Market, newest first. */
export async function listPageLayouts(
  deps: PageLayoutDependencies,
  context: CallContext,
): Promise<Result<readonly PageLayoutView[], PageLayoutFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const rows = await deps.unitOfWork.run<readonly SavedPageLayout[], PageLayoutFailure>(
    context.market,
    async () => ok(await deps.layouts.list(context.market)),
    { readOnly: true },
  );
  if (!rows.ok) return err(rows.error);
  return ok(rows.value.flatMap((row) => viewOf(row) ?? []));
}

/** Reads `{ name }`: the name an admin gives the layout. */
export function parseLayoutName(body: unknown): { name: string } | Problems {
  const problems: Problems = [];
  if (!closedObject(problems, '', body, ['name'])) return problems;
  const name = text(problems, 'name', body.name, LAYOUT_NAME_MAX);
  if (problems.length > 0 || name === null) {
    if (problems.length === 0) problem(problems, at('', 'name'), 'required');
    return problems;
  }
  return { name };
}

/** Saves a dynamic page's newest content (its draft, else its published version) as a layout. */
export async function savePageLayout(
  deps: PageLayoutDependencies,
  context: CallContext,
  input: { readonly page: unknown; readonly body: unknown },
): Promise<Result<PageLayoutView, PageLayoutFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const ref = pageRefOf(input.page);
  if (ref === null || ref.kind !== 'id') return err({ code: 'storefront.page-not-found' });
  const named = parseLayoutName(input.body);
  if (Array.isArray(named)) return err({ code: 'validation.failed', fields: named });
  const { name } = named;
  const at = deps.clock.now();
  return deps.unitOfWork.run<PageLayoutView, PageLayoutFailure>(context.market, async () => {
    const page = await deps.pages.findPage(context.market, ref.id);
    if (page === null || page.kind !== 'dynamic') {
      return err({ code: 'storefront.page-not-found' } as const);
    }
    const version =
      (await deps.pages.findDraft(context.market, page.id)) ??
      (await deps.pages.findPublished(context.market, page.id));
    if (version === null) return err({ code: 'storefront.nothing-to-publish' } as const);
    if ((await deps.layouts.count(context.market)) >= MAX_SAVED_PAGE_LAYOUTS) {
      return err({ code: 'storefront.page-layouts-full' } as const);
    }
    const template = templateOf(page.templateKey);
    const content = readContent(template, version, false);
    const saved: SavedPageLayout = {
      id: deps.ids.next<'StorefrontPageLayout'>(),
      name,
      templateKey: page.templateKey,
      placements: storedPlacements(content.placements),
      layout: content.layout === null ? null : storedLayout(content.layout),
      createdAt: at,
      createdBy: admin.accountId,
    };
    await deps.layouts.insert(context.market, saved);
    await deps.audit.record(
      context,
      StorefrontPageLayoutSaved.entry(saved.id, {
        after: { template: saved.templateKey, moduleCount: placementCount(content.placements) },
      }),
    );
    return ok(viewOf(saved)!);
  });
}

/** Deletes a saved layout. */
export async function deletePageLayout(
  deps: PageLayoutDependencies,
  context: CallContext,
  idInput: unknown,
): Promise<Result<null, PageLayoutFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const id = typeof idInput === 'string' ? parseId<'StorefrontPageLayout'>(idInput) : null;
  if (id === null || !id.ok) return err({ code: 'storefront.page-layout-not-found' });
  return deps.unitOfWork.run<null, PageLayoutFailure>(context.market, async () => {
    const saved = await deps.layouts.find(context.market, id.value);
    if (saved === null || !(await deps.layouts.delete(context.market, id.value))) {
      return err({ code: 'storefront.page-layout-not-found' } as const);
    }
    await deps.audit.record(
      context,
      StorefrontPageLayoutDeleted.entry(saved.id, { before: { template: saved.templateKey } }),
    );
    return ok(null);
  });
}
