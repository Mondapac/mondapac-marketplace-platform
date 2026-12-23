import { applyLayout, layoutRulesOf, storedLayout, type Layout, type Section } from './layout';
import { parseModuleConfig } from './modules';
import type { Placement, Placements } from './placements';
import { templateOf, type DefaultPlacement, type TemplateDefinition } from './templates';

// Where a new page starts (page editor design v5 section 7, PR 3.1): one of the ready
// arrangements below, a copy of another page, a layout an admin saved, or the template's own
// defaults ("Blank"). Arrangements are code, never rows, and hold no invented copy: only modules
// whose texts are optional or taken from the page's own title, so a new page never goes live with
// words nobody wrote. Every arrangement passes the same layout check as an admin's own edit.

/** A new section of an arrangement, before its ids exist. */
interface SectionSpec {
  readonly slot: string;
  readonly preset: Section['preset'];
  readonly width?: Section['width'];
  readonly background?: Section['background'];
  readonly columns: readonly (readonly DefaultPlacement[])[];
}

export interface Arrangement {
  readonly key: string;
  readonly templateKey: string;
  readonly sections: (page: { readonly title: string }) => readonly SectionSpec[];
}

const shelf = (kind: 'bestsellers' | 'specials' | 'linked'): DefaultPlacement => ({
  module: 'product-shelf',
  config: { source: { kind }, limit: 12 },
});

const campaignBanner = (title: string): DefaultPlacement => ({
  module: 'banner',
  config: { title, image: { ref: 'campaign-default', alt: title } },
});

/** The ready arrangements, in the order the "New page" form lists them. */
export const ARRANGEMENTS: readonly Arrangement[] = [
  {
    key: 'sale-campaign',
    templateKey: 'campaign-landing',
    sections: ({ title }) => [
      { slot: 'hero', preset: 'one', width: 'full', columns: [[campaignBanner(title)]] },
      {
        slot: 'benefits',
        preset: 'one',
        columns: [
          [{ module: 'info-strip', config: { items: [{ icon: 'delivery' }, { icon: 'tax' }] } }],
        ],
      },
      { slot: 'main', preset: 'one', columns: [[shelf('specials')]] },
      { slot: 'main', preset: 'one', background: 'tint', columns: [[shelf('bestsellers')]] },
    ],
  },
  {
    key: 'season-event',
    templateKey: 'campaign-landing',
    sections: ({ title }) => [
      { slot: 'hero', preset: 'one', width: 'full', columns: [[campaignBanner(title)]] },
      {
        slot: 'main',
        preset: 'two-thirds-one-third',
        columns: [[shelf('specials')], [campaignBanner(title)]],
      },
      { slot: 'main', preset: 'one', background: 'tint', columns: [[shelf('bestsellers')]] },
    ],
  },
  {
    key: 'brand-page',
    templateKey: 'brand-page',
    sections: ({ title }) => [
      {
        slot: 'header',
        preset: 'one',
        width: 'full',
        columns: [[{ module: 'brand-header', config: { name: title } }]],
      },
      {
        slot: 'main',
        preset: 'one-third-two-thirds',
        columns: [[campaignBanner(title)], [shelf('linked')]],
      },
    ],
  },
  {
    key: 'information',
    templateKey: 'info-page',
    sections: ({ title }) => [
      {
        slot: 'body',
        preset: 'one',
        width: 'narrow',
        columns: [
          [
            {
              module: 'text-block',
              config: { blocks: [{ type: 'heading', level: 2, text: title }] },
            },
          ],
        ],
      },
    ],
  },
];

export const ARRANGEMENT_KEYS: readonly string[] = ARRANGEMENTS.map((entry) => entry.key);

export const arrangementOf = (key: string): Arrangement | undefined =>
  ARRANGEMENTS.find((entry) => entry.key === key);

/** The modules and layout a new page starts with. */
export interface StartContent {
  readonly placements: Placements;
  /** Null: no stored layout (one column, as the template's defaults give). */
  readonly layout: Layout | null;
}

/**
 * Builds an arrangement for a page called `title`. The arrangements are code, so one that fails
 * its own checks (a module not allowed in its slot, a column too narrow) is a bug and throws.
 */
export function arrangementContent(
  arrangement: Arrangement,
  page: { readonly title: string },
  nextId: () => string,
): StartContent {
  const template = templateOf(arrangement.templateKey);
  const rules = layoutRulesOf(template, false);
  if (rules === null) throw new Error(`storefront.arrangement-invalid:${arrangement.key}`);
  const bySlot = new Map<string, Placement[]>();
  const sections: Record<string, Section[]> = {};
  for (const spec of arrangement.sections(page)) {
    const slot = template.slots.find((entry) => entry.key === spec.slot);
    const columns = spec.columns.map((list) =>
      list.map((entry) => {
        const parsed = parseModuleConfig(entry.module, entry.config);
        if (!parsed.ok || slot === undefined || !slot.modules.includes(entry.module)) {
          throw new Error(`storefront.arrangement-invalid:${arrangement.key}.${spec.slot}`);
        }
        const placement: Placement = {
          id: nextId(),
          module: entry.module,
          enabled: true,
          config: parsed.config,
          revision: 1,
        };
        bySlot.set(spec.slot, [...(bySlot.get(spec.slot) ?? []), placement]);
        return placement.id;
      }),
    );
    sections[spec.slot] = [
      ...(sections[spec.slot] ?? []),
      {
        id: nextId(),
        preset: spec.preset,
        width: spec.width ?? 'content',
        background: spec.background ?? 'none',
        spacing: 'normal',
        title: null,
        seeAll: null,
        showOn: 'all',
        onPhones: 'stack',
        shown: true,
        columns: columns.map((modules) => ({ modules })),
      },
    ];
  }
  const placed = Object.fromEntries(
    template.slots
      .filter((slot) => slot.kind === 'modules')
      .map((slot) => [slot.key, bySlot.get(slot.key) ?? []]),
  ) as Placements;
  const checked = applyLayout(
    template,
    rules,
    placed,
    Object.fromEntries(
      template.slots
        .filter((slot) => slot.kind === 'modules')
        .map((slot) => [
          slot.key,
          storedLayout({ [slot.key]: sections[slot.key] ?? [] })[slot.key],
        ]),
    ),
  );
  if (!checked.ok) throw new Error(`storefront.arrangement-invalid:${arrangement.key}`);
  return { placements: checked.placements, layout: checked.layout };
}

/**
 * A copy of a page's modules and layout with new ids: every module and every section gets a new
 * id and the module's revision starts at 1, so the copy shares nothing with the original.
 */
export function copyContent(
  template: TemplateDefinition,
  source: StartContent,
  nextId: () => string,
): StartContent {
  const renamed = new Map<string, string>();
  const placements: Record<string, Placement[]> = {};
  for (const slot of template.slots) {
    if (slot.kind !== 'modules') continue;
    placements[slot.key] = (source.placements[slot.key] ?? []).map((entry) => {
      const id = nextId();
      renamed.set(entry.id, id);
      return { ...entry, id, revision: 1 };
    });
  }
  if (source.layout === null) return { placements, layout: null };
  const layout: Record<string, Section[]> = {};
  for (const [slot, list] of Object.entries(source.layout)) {
    layout[slot] = list.map((section) => ({
      ...section,
      id: nextId(),
      columns: section.columns.map((column) => ({
        modules: column.modules.flatMap((id) => {
          const next = renamed.get(id);
          return next === undefined ? [] : [next];
        }),
      })),
    }));
  }
  return { placements, layout };
}
