import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { Problems } from '../domain/fields';
import { showcaseRefs } from '../domain/placements';
import { MAX_SHOWCASES_PER_PAGE } from '../domain/showcases';
import {
  adminOf,
  detailOf,
  pageRefOf,
  publishPageInUnit,
  reviewedOf as reviewedPageOf,
  type PageDetailView,
  type PageFailure,
} from './page-flow';
import { knownPrograms } from './page-programs';
import type { Stamp } from './ports/page.repository';
import {
  prepareShowcasePublish,
  publishPreparedShowcase,
  reviewedOf as reviewedShowcaseOf,
  type PreparedShowcasePublish,
  type Reviewed,
  type ShowcaseFailure,
} from './showcase-flow';
import type { StorefrontDependencies } from './storefront-dependencies';

// A page published together with the draft showcases it holds (page editor design v5, section 7;
// john's Q2, 22 Dec 2026): one write unit, so buyers never see the page with a showcase that is
// still a draft, or a showcase published for a page that was refused. The use case needs both
// protected keys (storefront.page.publish and storefront.showcase.publish); an admin without the
// showcase key publishes the page alone through the page's own route. One showcase refused rolls
// the whole unit back (page included) and the answer names that showcase. The events (the
// information-page words, a showcase's texts) are outbox rows of the same unit, so they leave only
// after commit; the buyers' showcase answer cache is keyed by the state counter the publish
// raises, so a rolled-back publish leaves nothing to clear.

/** One showcase the publisher ticked: its id and the draft they reviewed in the dialog. */
interface TickedShowcase {
  readonly id: Id<'StorefrontShowcase'>;
  readonly reviewed: Reviewed;
}

/** A refusal of the combined publish: the page's own, or one showcase's, named. */
export type PageWithShowcasesFailure =
  | PageFailure
  | {
      readonly code: 'storefront.page-showcase-refused';
      readonly showcase: {
        readonly id: string;
        /** The showcase's internal name, as the publish dialog lists it; null when not found. */
        readonly name: string | null;
        /** The showcase publish's own refusal code (`storefront.showcase-draft-changed`, ...). */
        readonly code: string;
        readonly checks?: readonly { readonly code: string; readonly path: string }[];
      };
    };

/** The request body as the route takes it: `{versionNo, updatedAt, showcases: [...]}`. */
function parseBody(
  body: unknown,
):
  | { readonly ok: true; readonly page: unknown; readonly showcases: readonly TickedShowcase[] }
  | { readonly ok: false; readonly problems: Problems } {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, problems: [{ path: '', code: 'format' }] };
  }
  const { showcases, ...page } = body as Record<string, unknown>;
  if (!Array.isArray(showcases)) {
    return {
      ok: false,
      problems: [{ path: 'showcases', code: showcases === undefined ? 'required' : 'format' }],
    };
  }
  // At least one: with none ticked the page's own route publishes it (and needs no showcase key).
  if (showcases.length === 0)
    return { ok: false, problems: [{ path: 'showcases', code: 'empty' }] };
  if (showcases.length > MAX_SHOWCASES_PER_PAGE) {
    return { ok: false, problems: [{ path: 'showcases', code: 'too-many' }] };
  }
  const problems: { path: string; code: string }[] = [];
  const ticked: TickedShowcase[] = [];
  const seen = new Set<string>();
  showcases.forEach((entry: unknown, index) => {
    const path = `showcases.${index}`;
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      problems.push({ path, code: 'format' });
      return;
    }
    const { id, ...draft } = entry as Record<string, unknown>;
    const parsedId = typeof id === 'string' ? parseId<'StorefrontShowcase'>(id) : null;
    if (parsedId === null || !parsedId.ok) {
      problems.push({ path: `${path}.id`, code: id === undefined ? 'required' : 'format' });
    } else if (seen.has(parsedId.value)) {
      problems.push({ path: `${path}.id`, code: 'duplicate' });
    } else {
      seen.add(parsedId.value);
    }
    const reviewed = reviewedShowcaseOf(draft);
    if (Array.isArray(reviewed)) {
      for (const problem of reviewed) {
        problems.push({
          path: problem.path === '' ? path : `${path}.${problem.path}`,
          code: problem.code,
        });
      }
    } else if (parsedId !== null && parsedId.ok) {
      ticked.push({ id: parsedId.value, reviewed });
    }
  });
  if (problems.length > 0) return { ok: false, problems: problems.slice(0, 20) };
  return { ok: true, page, showcases: ticked };
}

/** The named refusal of one showcase: the whole publish is rolled back. */
function refusedShowcase(
  id: string,
  name: string | null,
  failure: ShowcaseFailure,
): PageWithShowcasesFailure {
  return {
    code: 'storefront.page-showcase-refused',
    showcase: {
      id,
      name,
      code: failure.code,
      ...(failure.code === 'storefront.showcase-checks-failed'
        ? { checks: failure.checks.map((check) => ({ code: check.code, path: check.path })) }
        : {}),
    },
  };
}

/**
 * `storefront.publish-page-with-showcases`: the page's draft and every ticked showcase's draft go
 * live in one unit. Each ticked showcase must be one the page's draft shows; the claim terms are
 * matched for each before the write unit (the certification facade opens a unit of its own), then
 * inside it the page publishes first (its checks lock the showcases it names) and each showcase
 * after, in id order (a fixed lock order). Every audit row and event of the publish carries the
 * request's correlation id, which ties the page and its showcases together. Navigation is never
 * published here (it holds no showcases).
 */
export async function publishPageWithShowcases(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly page: unknown; readonly body: unknown },
): Promise<Result<PageDetailView, PageWithShowcasesFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const ref = pageRefOf(input?.page);
  if (ref === null) return err({ code: 'storefront.page-not-found' });
  const parsed = parseBody(input?.body);
  if (!parsed.ok) return err({ code: 'validation.failed', fields: parsed.problems });
  const reviewed = reviewedPageOf(parsed.page);
  if (Array.isArray(reviewed)) return err({ code: 'validation.failed', fields: reviewed });

  const prepared: PreparedShowcasePublish[] = [];
  for (const showcase of parsed.showcases) {
    const one = await prepareShowcasePublish(deps, context, showcase.id, showcase.reviewed);
    if (!one.ok) return err(refusedShowcase(showcase.id, null, one.error));
    prepared.push(one.value);
  }

  const programs = await knownPrograms(deps, context);
  const stamp: Stamp = { at: deps.clock.now(), by: admin.accountId };
  return deps.unitOfWork.run<PageDetailView, PageWithShowcasesFailure>(context.market, async () => {
    const published = await publishPageInUnit(deps, context, {
      ref,
      reviewed,
      programs,
      stamp,
      navigation: false,
    });
    if (!published.ok) return published;
    // Only a showcase the published draft shows: a tick is never a way to publish another one.
    const onPage = new Set(showcaseRefs(published.value.placements).map((one) => one.showcaseId));
    // Locked in id order, whatever the order ticked: two publishes that share showcases never
    // wait on each other's locks in opposite orders (Hassan, PR 2098).
    const byId = [...prepared].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    for (const one of byId) {
      if (!onPage.has(one.id)) {
        return err(refusedShowcase(one.id, null, { code: 'storefront.showcase-not-found' }));
      }
      const done = await publishPreparedShowcase(deps, context, one, stamp);
      if (!done.ok) {
        const found = await deps.showcases.findShowcase(context.market, one.id);
        return err(refusedShowcase(one.id, found?.internalName ?? null, done.error));
      }
    }
    return ok((await detailOf(deps, context, { kind: 'id', id: published.value.page.id }))!);
  });
}
