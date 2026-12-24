import { problem, type Problems } from './fields';
import { MEMBERSHIP_TEMPLATE_KEY, PLAN_MODULES, SYSTEM_PAGE_LIST } from './templates';

// The modules that show a program of the plan builder (membership plan v5.2 section 13; build PR
// 1.4): what they name, what makes one wrong, and what a page shows when a program is not live.
// A module holds ids and display settings only; memberships owns every price, rate and benefit.

// The parts of a stored and of a served page that the rules below read. Not the types of
// ./placements and ./layout: placements asks these rules when a page is published.
interface ShownModule {
  readonly id: string;
  readonly module: string;
  readonly config: Readonly<Record<string, unknown>>;
}
interface PlacedModule extends ShownModule {
  readonly enabled: boolean;
}
type PlacedModules = Readonly<Record<string, readonly PlacedModule[]>>;
interface ShownSlot {
  readonly modules: readonly ShownModule[];
}
interface ShownSection {
  readonly columns: readonly { readonly modules: readonly string[] }[];
}

export const isPlanModule = (module: string): boolean =>
  (PLAN_MODULES as readonly string[]).includes(module);

/** The most programs one page reads. */
export const MAX_PROGRAMS_PER_PAGE = 4;

/** A program an admin may put on a page, as memberships names it. */
export interface PlanProgramChoice {
  readonly id: string;
  readonly name: string;
  readonly audience: 'buyer' | 'seller';
  readonly status: 'off' | 'on';
  readonly plans: readonly {
    readonly id: string;
    readonly name: string;
    readonly published: boolean;
  }[];
  /** The benefits a comparison can show, by key. */
  readonly benefits: readonly string[];
}

/**
 * Conditions of a plan in the words of the library: `key` names the sentence, `value` its numbers (an
 * amount of money is `{ amount, currency }`, minor units as a whole-number text).
 */
export interface PageConditions {
  readonly mode: 'all' | 'any';
  readonly items: readonly (
    { readonly key: string; readonly value: Readonly<Record<string, unknown>> } | PageConditions
  )[];
}

/** A program as the page's own answer carries it: plain data, ready for the wire. */
export interface PageProgram {
  readonly id: string;
  readonly audience: 'buyer' | 'seller';
  readonly plans: readonly {
    readonly id: string;
    readonly name: string;
    readonly description: string | null;
    readonly tone: string;
    readonly isDefault: boolean;
    readonly offers: readonly {
      readonly kind: 'pass' | 'fee' | 'invite';
      /** Minor units as a whole-number text, tax included; null for an invite. */
      readonly price: { readonly amount: string; readonly currency: string } | null;
      readonly months: number;
      readonly trialDays: number;
    }[];
    readonly benefits: readonly {
      readonly key: string;
      readonly value: Readonly<Record<string, unknown>>;
    }[];
    /** Who it is for, what gives it without paying, and what keeps it; null: no condition. */
    readonly audience: PageConditions | null;
    readonly entry: PageConditions | null;
    readonly stay: PageConditions | null;
  }[];
}

/** The program ids that modules name, each once, in page order. */
export function programIdsOf(slots: readonly ShownSlot[]): readonly string[] {
  const ids = slots
    .flatMap((slot) => slot.modules)
    .filter((entry) => isPlanModule(entry.module))
    .flatMap(({ config }) => (typeof config.programId === 'string' ? [config.programId] : []));
  return [...new Set(ids)].slice(0, MAX_PROGRAMS_PER_PAGE);
}

/** Every plan module of a version with its path in a problem list. */
const planPlacements = (
  placements: PlacedModules,
): readonly { readonly path: string; readonly entry: PlacedModule }[] =>
  Object.entries(placements).flatMap(([slot, list]) =>
    list.flatMap((entry, index) =>
      isPlanModule(entry.module) ? [{ path: `slots.${slot}[${index}]`, entry }] : [],
    ),
  );

/** The system pages made to show plans: `club` and `sell-plans`. */
export const PLAN_PAGE_KEYS: readonly string[] = SYSTEM_PAGE_LIST.filter(
  (page) => page.templateKey === MEMBERSHIP_TEMPLATE_KEY,
).map((page) => page.key);

export const holdsPlanModule = (placements: PlacedModules): boolean =>
  planPlacements(placements).length > 0;

/** Whether numbers typed on a page may stop matching the plans it shows. */
export const showsPlans = (templateKey: string, placements: PlacedModules): boolean =>
  templateKey === MEMBERSHIP_TEMPLATE_KEY || holdsPlanModule(placements);

/** What stops a publish without asking memberships: a module with no program, or too many. */
export function planPublishProblems(
  placements: PlacedModules,
  /** With a layout: the placements of its shown sections; the others count as switched off. */
  shown?: ReadonlySet<string>,
): Problems {
  const problems: Problems = [];
  const seen = new Set<string>();
  for (const { path, entry } of planPlacements(placements)) {
    if (!entry.enabled || !(shown?.has(entry.id) ?? true)) continue;
    const { programId } = entry.config;
    if (typeof programId !== 'string') {
      problem(problems, path, 'needs-program');
      continue;
    }
    seen.add(programId);
    if (seen.size > MAX_PROGRAMS_PER_PAGE) problem(problems, path, 'too-many-programs');
  }
  return problems;
}

/** What is wrong with one module's program and plans, by setting; nothing when it names none. */
export function planConfigProblems(
  module: string,
  config: Readonly<Record<string, unknown>>,
  programs: readonly PlanProgramChoice[],
  path = 'config',
): Problems {
  const problems: Problems = [];
  if (!isPlanModule(module)) return problems;
  const named = [
    ...(Array.isArray(config.planIds) ? (config.planIds as unknown[]) : []),
    ...(config.featuredPlanId === undefined ? [] : [config.featuredPlanId]),
  ];
  if (config.programId === undefined) {
    // Plans belong to a program: without one they name nothing.
    if (named.length > 0) problem(problems, `${path}.programId`, 'required');
    return problems;
  }
  const program = programs.find((entry) => entry.id === config.programId);
  if (program === undefined) {
    problem(problems, `${path}.programId`, 'not-found');
    return problems;
  }
  // "My membership" reads the buyer's own membership, which a seller program has none of.
  if (module === 'my-membership' && program.audience !== 'buyer') {
    problem(problems, `${path}.programId`, 'needs-buyer-program');
  }
  const plans = new Set<unknown>(program.plans.map((plan) => plan.id));
  if (named.some((id) => !plans.has(id))) problem(problems, `${path}.planIds`, 'not-found');
  return problems;
}

/** {@link planConfigProblems} of every switched-on plan module, for a publish. */
export const planReferenceProblems = (
  placements: PlacedModules,
  programs: readonly PlanProgramChoice[],
): Problems =>
  planPlacements(placements)
    .filter(({ entry }) => entry.enabled)
    .flatMap(({ path, entry }) => planConfigProblems(entry.module, entry.config, programs, path));

/** The slots of a served page and the sections of each, by slot. */
interface PageParts<Slot, Section> {
  readonly slots: readonly Slot[];
  readonly layout: Readonly<Record<string, readonly Section[]>> | null;
}

/**
 * The page without the plan modules whose program is not live: buyers never read words about a
 * program that is off. A section left with no module goes too.
 */
export function withLivePrograms<Slot extends ShownSlot, Section extends ShownSection>(
  page: PageParts<Slot, Section>,
  live: ReadonlySet<string>,
): PageParts<Slot, Section> {
  const gone = new Set(
    page.slots
      .flatMap((slot) => slot.modules)
      .filter(
        ({ module, config }) =>
          isPlanModule(module) &&
          !(typeof config.programId === 'string' && live.has(config.programId)),
      )
      .map((entry) => entry.id),
  );
  if (gone.size === 0) return page;
  const kept = (section: Section): Section => ({
    ...section,
    columns: section.columns.map((column) => ({
      modules: column.modules.filter((id) => !gone.has(id)),
    })),
  });
  return {
    slots: page.slots.map((slot) => ({
      ...slot,
      modules: slot.modules.filter((entry) => !gone.has(entry.id)),
    })),
    layout:
      page.layout === null
        ? null
        : Object.fromEntries(
            Object.entries(page.layout).map(([key, sections]) => [
              key,
              sections
                .map(kept)
                .filter((section) => section.columns.some((column) => column.modules.length > 0)),
            ]),
          ),
  };
}

const CURRENCY_CODES = Intl.supportedValuesOf('currency').join('|');
const MONEY_WORDS = 'dollars?|cents?|دلار|سنت|تومان|ریال';
const PERCENT_WORDS = 'percent|per\\s?cent|pct|درصد';

/** A price or a percentage as an admin may type it, in any script's digits. */
const PRICE_OR_RATE: readonly RegExp[] = [
  /[%٪﹪％]|\p{Sc}\s*\p{Nd}|\p{Nd}\s*\p{Sc}/u,
  new RegExp(`\\p{Nd}\\s*(?:${MONEY_WORDS}|${PERCENT_WORDS})(?!\\p{L})`, 'iu'),
  // Codes in capitals only: "all 3 plans" is not a price in Albanian lek (ALL).
  new RegExp(
    `(?<!\\p{L})(?:${CURRENCY_CODES})\\s*\\p{Nd}|\\p{Nd}\\s*(?:${CURRENCY_CODES})(?!\\p{L})`,
    'u',
  ),
];

/**
 * Whether a text states a price or a percentage. On a page that shows plans such a number does not
 * follow the plan when it changes, so the editor warns before a publish; it never refuses.
 */
export const statesPriceOrRate = (text: string): boolean =>
  PRICE_OR_RATE.some((pattern) => pattern.test(text));
