import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result, Temporal } from '@mondapac/shared-kernel';
import { StorefrontBrandReferencesMoved } from '../../domain/audit';
import {
  brandResolver,
  placesToKeep,
  settleBrands,
  showcaseBrands,
  sliderBrands,
  withShowcaseBrands,
  withSliderBrands,
  type BrandCopy,
  type BrandMergeFact,
  type ShowcaseBody,
} from '../../domain/brand-references';
import { StorefrontShowcaseTextsChangedEvent } from '../../domain/events';
import type { MenuPageAssignment, MenuPageTarget } from '../../domain/mega-menu-pages';
import { MAX_VERSIONS_PER_SHOWCASE, readConfig, storedConfig } from '../../domain/showcases';
import { SLIDER_LIMITS, type SliderDocument } from '../../domain/sliders';
import type { BrandReferenceOwner, BrandReferencePlace } from '../ports/brand-reference.store';
import type { MegaMenuSettingsRecord } from '../ports/mega-menu-settings.store';
import type { ShowcaseRecord, ShowcaseVersionRecord } from '../ports/showcase.repository';
import { sliderVersionKey, type SliderRecord } from '../ports/slider.store';
import { MAX_SHOWCASES_LISTED } from '../showcase-flow';
import { sliderTextsChanged } from '../slider/slider-events';
import type { BrandReferenceDependencies } from '../storefront-dependencies';

// Brand references of the site's content follow brand merges (brands upgrade PR 2.2, design
// section 6). Catalog says a merge or an Undo happened; only storefront writes its content.
//
// - Sliders (a slide's link, "See all"), showcases (source, filter, fallback, hand-picked brands)
//   and the mega menu of a brand's page name the target from then on, both in what buyers see and
//   in the draft, and name the source again after an Undo. What an admin changed since stays.
// - What buyers see changes only by a new published version, as every publish does, so the history
//   shows it and the caches follow. A draft stays a draft, and a submitted one stays submitted.
// - One unit per event. The settings row of the mega menus is locked first, then sliders and
//   showcases in id order, so two events of a Market never work at once and none waits on a page.
// - Nothing here asks whether the target is live: catalog merges only into an active brand.

/** The account the moves write as: not a person, so the histories name nobody. */
export const BRAND_REFERENCE_EDITOR = '00000000-0000-7000-8000-000000000000' as Id<'Account'>;
const TIMEOUT_MS = 30_000;

/** What catalog's event says; `undone`: the merge was undone. */
export interface BrandMergeNews {
  readonly runId: string;
  readonly sourceBrandId: string;
  readonly targetBrandId: string;
  readonly undone: boolean;
  readonly at: Temporal.Instant;
}

export interface BrandReferenceMoveReport {
  readonly sliders: number;
  readonly showcases: number;
  readonly menuPages: number;
  /** Sliders and showcases that hold a reference but have no version left to write. */
  readonly skipped: number;
}

export type BrandReferenceFailure = { readonly code: 'access.denied' };

const NOTHING: BrandReferenceMoveReport = { sliders: 0, showcases: 0, menuPages: 0, skipped: 0 };

interface Move {
  readonly deps: BrandReferenceDependencies;
  readonly context: CallContext;
  readonly market: MarketContext;
  readonly resolve: (brandId: string) => string;
  /** The brand a merge just took away; null for an Undo. */
  readonly source: string | null;
  readonly at: Temporal.Instant;
}

type Outcome = 'moved' | 'unchanged' | 'skipped';

/** Applies one merge or Undo to the Market's content; one already applied changes nothing. */
export async function moveBrandReferences(
  deps: BrandReferenceDependencies,
  context: CallContext,
  news: BrandMergeNews,
): Promise<Result<BrandReferenceMoveReport, BrandReferenceFailure>> {
  if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
  const market = context.market;
  return deps.unitOfWork.run<BrandReferenceMoveReport, BrandReferenceFailure>(
    market,
    async () => {
      const settings = await deps.menuSettings.lock(market);
      const known = await deps.brandReferences.findMerge(market, news.runId);
      if (known !== null && (known.undone || !news.undone)) return ok(NOTHING);
      if (known === null) {
        const merge: BrandMergeFact = {
          runId: news.runId,
          sourceBrandId: news.sourceBrandId,
          targetBrandId: news.targetBrandId,
          at: news.at.epochMilliseconds,
        };
        await deps.brandReferences.addMerge(market, merge, news.undone ? news.at : null);
        // The Undo came first: the merge moved nothing yet, and never will.
        if (news.undone) return ok(NOTHING);
      } else {
        await deps.brandReferences.markUndone(market, news.runId, news.at);
      }
      const move: Move = {
        deps,
        context,
        market,
        resolve: brandResolver(await deps.brandReferences.openMerges(market)),
        source: news.undone ? null : news.sourceBrandId,
        at: deps.clock.now(),
      };
      const places = await deps.brandReferences.places(market);
      const menuPages = await moveMenuPages(move, places, settings);
      const sliders = await moveSliders(move, places);
      const showcases = await moveShowcases(move, places);
      const report: BrandReferenceMoveReport = {
        menuPages,
        sliders: countOf(sliders, 'moved'),
        showcases: countOf(showcases, 'moved'),
        skipped: countOf(sliders, 'skipped') + countOf(showcases, 'skipped'),
      };
      if (report.menuPages + report.sliders + report.showcases + report.skipped > 0) {
        await deps.audit.record(
          context,
          StorefrontBrandReferencesMoved.entry(news.runId as Id<'BrandMergeRun'>, {
            after: {
              cause: news.undone ? 'merge-undone' : 'merged',
              sourceBrandId: news.sourceBrandId as Id<'Brand'>,
              targetBrandId: news.targetBrandId as Id<'Brand'>,
              sliderCount: report.sliders,
              showcaseCount: report.showcases,
              menuPageCount: report.menuPages,
              skippedCount: report.skipped,
            },
          }),
        );
      }
      return ok(report);
    },
    { timeoutMs: TIMEOUT_MS },
  );
}

const countOf = (outcomes: readonly Outcome[], wanted: Outcome): number =>
  outcomes.filter((outcome) => outcome === wanted).length;

const placesOf = (
  places: readonly BrandReferencePlace[],
  owner: BrandReferenceOwner,
  ownerId: string,
): readonly BrandReferencePlace[] =>
  places.filter((place) => place.owner === owner && place.ownerId === ownerId);

const names = (copies: readonly BrandCopy[], brandId: string | null): boolean =>
  brandId !== null &&
  copies.some((copy) => [...copy.slots.values()].some((brands) => brands.includes(brandId)));

// ---- the mega menu of a brand's page ----

const brandPage = (brandId: string): MenuPageTarget => ({ kind: 'brand', key: brandId });
/** A brand page's menu has no versions: one place, named so. */
const MENU_PLACE = { version: 'page', working: true, slot: 'menu' } as const;

/**
 * The menu a brand's page was given goes to the page buyers land on now. A page that has a menu of
 * its own keeps it, and the merged brand's row then stays where it is.
 */
async function moveMenuPages(
  move: Move,
  places: readonly BrandReferencePlace[],
  settings: MegaMenuSettingsRecord,
): Promise<number> {
  const { deps, market } = move;
  const stamp = { at: move.at, by: BRAND_REFERENCE_EDITOR };
  // The brand whose page the menu was chosen for, and the page that has it now.
  const given = new Map(
    places
      .filter((place) => place.owner === 'mega-menu')
      .map((place) => [place.ownerId, place.written[0]!]),
  );
  if (move.source !== null && ![...given.values()].includes(move.source)) {
    given.set(move.source, move.source);
  }
  let moved = 0;
  for (const [base, now] of given) {
    const next = move.resolve(base);
    if (next === now) continue;
    const rows = await deps.menuSettings.assignments(market, {
      targets: [brandPage(now), brandPage(next)],
    });
    const row = rows.find((entry) => entry.target.key === now);
    // An admin took the menu off since: the place is theirs.
    if (row === undefined) {
      await deps.brandReferences.replacePlaces(market, 'mega-menu', base, []);
      continue;
    }
    if (rows.some((entry) => entry.target.key === next)) continue;
    const assignment: MenuPageAssignment = { ...row, target: brandPage(next) };
    await deps.menuSettings.replaceAssignments(market, [brandPage(now)], [assignment], stamp);
    await deps.brandReferences.replacePlaces(
      market,
      'mega-menu',
      base,
      next === base ? [] : [{ ...MENU_PLACE, base: [base], written: [next] }],
    );
    moved += 1;
  }
  // An open "Shown on" tab was read before this: its save is refused, like after any page change.
  if (moved > 0) {
    await deps.menuSettings.save(market, settings, settings, stamp);
  }
  return moved;
}

// ---- sliders ----

interface SliderCopies {
  readonly published: SliderDocument | null;
  /** Null when the published version is the newest one: there is no separate draft. */
  readonly draft: SliderDocument | null;
  readonly restoredFrom: number | null;
  /** The newest version cannot be read, so no version may follow the published one. */
  readonly unreadableDraft: boolean;
  readonly copies: readonly BrandCopy[];
}

async function readSliders(
  deps: Pick<BrandReferenceDependencies, 'sliders'>,
  market: MarketContext,
  sliders: readonly SliderRecord[],
): Promise<ReadonlyMap<string, SliderCopies>> {
  const versions = await deps.sliders.versions(
    market,
    sliders.flatMap(({ id, version, publishedVersion }) =>
      [...new Set([version, publishedVersion ?? version])].map((one) => ({
        sliderId: id,
        version: one,
      })),
    ),
  );
  return new Map(
    sliders.map((slider): [string, SliderCopies] => {
      const { id, version, publishedVersion } = slider;
      const newest = versions.get(sliderVersionKey({ sliderId: id, version }));
      const hasDraft = version !== publishedVersion;
      const published =
        publishedVersion === null
          ? null
          : (versions.get(sliderVersionKey({ sliderId: id, version: publishedVersion }))
              ?.document ?? null);
      const draft = hasDraft ? (newest?.document ?? null) : null;
      const copyOf = (document: SliderDocument, of: number): BrandCopy => ({
        version: String(of),
        working: of === version,
        slots: sliderBrands(document),
      });
      return [
        id,
        {
          published,
          draft,
          restoredFrom: newest?.restoredFrom ?? null,
          unreadableDraft: hasDraft && draft === null,
          copies: [
            ...(published === null ? [] : [copyOf(published, publishedVersion!)]),
            ...(draft === null ? [] : [copyOf(draft, version)]),
          ],
        },
      ];
    }),
  );
}

async function moveSliders(
  move: Move,
  places: readonly BrandReferencePlace[],
): Promise<readonly Outcome[]> {
  const { deps, market } = move;
  const sliders = await deps.sliders.list(market);
  const read = await readSliders(deps, market, sliders);
  const touched = sliders
    .filter(
      ({ id }) =>
        placesOf(places, 'slider', id).length > 0 || names(read.get(id)!.copies, move.source),
    )
    .map(({ id }) => id)
    .sort();
  const outcomes: Outcome[] = [];
  for (const id of touched) {
    outcomes.push(await moveSlider(move, id, placesOf(places, 'slider', id)));
  }
  return outcomes;
}

async function moveSlider(
  move: Move,
  id: Id<'StorefrontSlider'>,
  tracked: readonly BrandReferencePlace[],
): Promise<Outcome> {
  const { deps, market } = move;
  const slider = await deps.sliders.lock(market, id);
  if (slider === null) return 'unchanged';
  const now = (await readSliders(deps, market, [slider])).get(id)!;
  const settled = settleBrands(now.copies, tracked, move.resolve, move.source);
  const changesOf = (document: SliderDocument | null, last: boolean) =>
    document === null ? null : (last ? settled.at(-1) : settled[0])!.changes;
  const published = changesOf(now.published, false);
  const draft = changesOf(now.draft, true);
  const publish = published !== null && published.size > 0;
  // A published version always goes before the draft, so the draft follows it even unchanged.
  const redraft = now.draft !== null && (publish || (draft !== null && draft.size > 0));
  const writes = (publish ? 1 : 0) + (redraft ? 1 : 0);
  if (writes > 0) {
    if ((publish && now.unreadableDraft) || slider.version + writes > SLIDER_LIMITS.versions) {
      return 'skipped';
    }
  }
  const record = { changedAt: move.at, changedBy: BRAND_REFERENCE_EDITOR };
  let version = slider.version;
  const written = new Map(now.copies.map((copy) => [copy.version, copy.version]));
  if (publish) {
    version += 1;
    await deps.sliders.append(market, id, {
      ...record,
      version,
      kind: 'published',
      restoredFrom: null,
      document: withSliderBrands(now.published!, published),
    });
    await deps.outbox.append(move.context, [sliderTextsChanged(id, version, move.at)]);
    written.set(String(slider.publishedVersion), String(version));
  }
  if (redraft) {
    version += 1;
    await deps.sliders.append(market, id, {
      ...record,
      version,
      kind: 'draft',
      restoredFrom: now.restoredFrom,
      document: withSliderBrands(now.draft, draft!),
    });
    written.set(String(slider.version), String(version));
    // It was waiting for approval, and still is: the same words, the same slides.
    if (slider.submittedVersion === slider.version && slider.submittedAt !== null) {
      await deps.sliders.submit(market, id, version, {
        at: slider.submittedAt,
        by: slider.submittedBy ?? BRAND_REFERENCE_EDITOR,
      });
    }
  }
  await deps.brandReferences.replacePlaces(
    market,
    'slider',
    id,
    placesToKeep(now.copies, settled).map((place) => ({
      ...place,
      version: written.get(place.version)!,
    })),
  );
  return writes > 0 ? 'moved' : 'unchanged';
}

// ---- showcases ----

interface ShowcaseCopy extends BrandCopy {
  readonly record: ShowcaseVersionRecord;
  readonly body: ShowcaseBody;
  readonly live: boolean;
}

async function readShowcases(
  deps: Pick<BrandReferenceDependencies, 'showcases'>,
  market: MarketContext,
  showcases: readonly ShowcaseRecord[],
): Promise<ReadonlyMap<string, readonly ShowcaseCopy[]>> {
  const versions = new Map(
    (
      await deps.showcases.versionsByIds(
        market,
        showcases.flatMap(({ liveVersionId, draftVersionId }) =>
          [liveVersionId, draftVersionId].filter((id) => id !== null),
        ),
      )
    ).map((version) => [version.id, version]),
  );
  return new Map(
    showcases.map((showcase) => [
      showcase.id,
      [showcase.liveVersionId, showcase.draftVersionId].flatMap((id): ShowcaseCopy[] => {
        const record = id === null ? undefined : versions.get(id);
        const config = record === undefined ? null : readConfig(showcase.content, record.config);
        // Settings that no longer read are never served and never written back.
        if (record === undefined || config === null) return [];
        const body = { config, items: record.items };
        return [
          {
            version: record.id,
            working: record.id === (showcase.draftVersionId ?? showcase.liveVersionId),
            slots: showcaseBrands(showcase.content, body),
            record,
            body,
            live: record.id === showcase.liveVersionId,
          },
        ];
      }),
    ]),
  );
}

const inUse = (showcase: ShowcaseRecord): boolean => showcase.state !== 'archived';

async function moveShowcases(
  move: Move,
  places: readonly BrandReferencePlace[],
): Promise<readonly Outcome[]> {
  const { deps, market } = move;
  const showcases = (await deps.showcases.listShowcases(market, MAX_SHOWCASES_LISTED)).filter(
    inUse,
  );
  const read = await readShowcases(deps, market, showcases);
  const touched = showcases
    .filter(
      ({ id }) => placesOf(places, 'showcase', id).length > 0 || names(read.get(id)!, move.source),
    )
    .map(({ id }) => id)
    .sort();
  const outcomes: Outcome[] = [];
  for (const id of touched) {
    outcomes.push(await moveShowcase(move, id, placesOf(places, 'showcase', id)));
  }
  return outcomes;
}

async function moveShowcase(
  move: Move,
  id: Id<'StorefrontShowcase'>,
  tracked: readonly BrandReferencePlace[],
): Promise<Outcome> {
  const { deps, market } = move;
  const showcase = await deps.showcases.lockShowcase(market, id);
  if (showcase === null || !inUse(showcase)) return 'unchanged';
  const copies = (await readShowcases(deps, market, [showcase])).get(id)!;
  const settled = settleBrands(copies, tracked, move.resolve, move.source);
  const stamp = { at: move.at, by: BRAND_REFERENCE_EDITOR };
  const written = new Map(copies.map((copy) => [copy.version, copy.version]));
  const changed = copies.flatMap((copy, index) => {
    const { changes } = settled[index]!;
    return changes.size === 0 ? [] : [{ copy, body: withShowcaseBrands(copy.body, changes) }];
  });
  const last = changed.some(({ copy }) => copy.live)
    ? await deps.showcases.lastVersionNo(market, id)
    : 0;
  if (last >= MAX_VERSIONS_PER_SHOWCASE) return 'skipped';
  for (const { copy, body } of changed) {
    const values = {
      layout: body.config.layout,
      sourceKind: body.config.source.kind,
      config: storedConfig(body.config),
      items: body.items,
    };
    if (!copy.live) {
      // The draft keeps its last save's time and author: a page schedule that will publish it is
      // still of this draft, and an open editor may still save.
      await deps.showcases.updateDraftVersion(market, showcase, copy.record.id, values, {
        at: copy.record.updatedAt,
        by: copy.record.updatedBy,
      });
      continue;
    }
    const next = deps.ids.next<'StorefrontShowcaseVersion'>();
    await deps.showcases.insertVersion(
      market,
      { id: next, showcaseId: id, versionNo: last + 1, content: showcase.content, ...values },
      stamp,
    );
    await deps.showcases.markPublished(market, next, stamp);
    await deps.showcases.updateShowcase(
      market,
      id,
      { liveVersionId: next, bumpState: true },
      stamp,
    );
    await deps.outbox.append(move.context, [
      StorefrontShowcaseTextsChangedEvent.record({
        aggregateId: id,
        aggregateVersion: showcase.rowVersion,
        occurredAt: move.at,
        payload: {},
      }),
    ]);
    written.set(copy.version, next);
  }
  await deps.brandReferences.replacePlaces(
    market,
    'showcase',
    id,
    placesToKeep(copies, settled).map((place) => ({
      ...place,
      version: written.get(place.version)!,
    })),
  );
  return changed.length > 0 ? 'moved' : 'unchanged';
}

// ---- what a merge would move (the impact box) ----

/** `name` is null when the caller may not see that kind of content by name. */
export interface BrandContentItem {
  readonly id: string;
  readonly name: string | null;
}

/** The content that names one brand now. */
export interface BrandContentUse {
  readonly sliders: readonly BrandContentItem[];
  readonly showcases: readonly BrandContentItem[];
  /** Whether the brand's page has a mega menu of its own (or none) that would go to the target. */
  readonly menuPage: boolean;
}

/** What names each of `brandIds` in this Market and would name `targetId` after a merge. */
export async function brandContentUses(
  deps: Pick<BrandReferenceDependencies, 'unitOfWork' | 'sliders' | 'showcases' | 'menuSettings'>,
  context: CallContext,
  targetId: string,
  brandIds: readonly string[],
  /** The kinds the caller may see by name; the others are only counted. */
  named: { readonly sliders: boolean; readonly showcases: boolean },
): Promise<Result<ReadonlyMap<string, BrandContentUse>, BrandReferenceFailure>> {
  const { market, actor } = context;
  if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
    return err({ code: 'access.denied' });
  }
  return deps.unitOfWork.run<ReadonlyMap<string, BrandContentUse>, BrandReferenceFailure>(
    market,
    async () => {
      const sliders = await deps.sliders.list(market);
      const sliderCopies = await readSliders(deps, market, sliders);
      const showcases = (await deps.showcases.listShowcases(market, MAX_SHOWCASES_LISTED)).filter(
        inUse,
      );
      const showcaseCopies = await readShowcases(deps, market, showcases);
      const pages = new Set(
        (
          await deps.menuSettings.assignments(market, {
            targets: [targetId, ...brandIds].map(brandPage),
          })
        ).map((row) => row.target.key),
      );
      return ok(
        new Map(
          brandIds.map((brandId) => [
            brandId,
            {
              sliders: sliders
                .filter(({ id }) => names(sliderCopies.get(id)!.copies, brandId))
                .map(({ id, name }) => ({ id, name: named.sliders ? name : null })),
              showcases: showcases
                .filter(({ id }) => names(showcaseCopies.get(id)!, brandId))
                .map(({ id, internalName }) => ({
                  id,
                  name: named.showcases ? internalName : null,
                })),
              menuPage: pages.has(brandId) && !pages.has(targetId),
            },
          ]),
        ),
      );
    },
    { readOnly: true },
  );
}
