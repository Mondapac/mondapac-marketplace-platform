import { err, ok, parsePlainText } from '@mondapac/shared-kernel';
import type { Id, MarketId, Result, Temporal } from '@mondapac/shared-kernel';
import type { LocalizedText } from './attribute-definition';
import { FOOD_FACTS_ATTRIBUTES, FOOD_FACTS_GROUP } from './food-facts';
import type { CategoryAuthorKind } from './platform-category';

const CODE = /^[a-z][a-z0-9_-]{0,63}$/;
const LOCALE = /^[a-z]{2,3}(-[A-Z][a-z]{3})?(-[A-Z]{2}|-[0-9]{3})?$/;
const NAME_MAX = 120;

/** The most groups, attributes per group and attributes in all one feature set may hold. */
export const FEATURE_SET_GROUPS_MAX = 20;
export const FEATURE_SET_GROUP_ATTRIBUTES_MAX = 50;
export const FEATURE_SET_ATTRIBUTES_MAX = 100;

/**
 * The shared Core group (attributes plan, package A4; core group plan, phase 3): the first group
 * of every feature set, holding the fields every product has: the brand, the country of origin and
 * the manufacturer or responsible party. Its members are fixed; only their level may be set,
 * except the brand, which is always required. Net quantity is not a Core member: it is a
 * structured variant field (core group plan, phase 2), as storage temperature and dangerous goods
 * are structured product fields (phase 1), not attributes.
 */
export const FEATURE_SET_CORE_GROUP = 'core';
export const FEATURE_SET_CORE_ATTRIBUTES: readonly string[] = [
  'brand',
  'country-of-origin',
  'manufacturer',
];
export const FEATURE_SET_CORE_REQUIRED: readonly string[] = ['brand'];

/**
 * Attributes no feature set holds any more (core group plan, phase 3): `description` repeated the
 * product's own description text. {@link coreUpgradeOf} takes them out of every set and an admin
 * save that lists one is refused. The definitions stay, so stored values are still read and
 * offered to the seller for the product's description (`retiredDescriptionOffers`).
 */
export const RETIRED_ATTRIBUTES: readonly string[] = ['description'];

/**
 * The level a Core member gets when {@link coreUpgradeOf} adds it, or when the entry it moves
 * carries no level of its own (a revision written before package A4).
 */
const CORE_UPGRADE_LEVEL: Readonly<Record<string, RequirementLevel>> = {
  brand: 'required',
  'country-of-origin': 'recommended',
  manufacturer: 'optional',
};

/** How much a seller must fill a field: refused when empty, asked for, or left to the seller. */
export type RequirementLevel = 'required' | 'recommended' | 'optional';
export const REQUIREMENT_LEVELS: readonly RequirementLevel[] = [
  'required',
  'recommended',
  'optional',
];

export interface FamilyAttribute {
  readonly code: string;
  /** True exactly when the level is `required` (the schema builder reads this flag). */
  readonly required: boolean;
  readonly isVariantOption: boolean;
  /** Absent in a revision written before package A4: it reads as required or optional. */
  readonly level?: RequirementLevel;
}

export interface FamilyGroup {
  readonly groupCode: string;
  /** The group's name per locale; absent in a revision written before package A4. */
  readonly names?: LocalizedText;
  readonly attributes: readonly FamilyAttribute[];
}

/** The level of an entry, whether or not its revision names one. */
export function levelOf(entry: FamilyAttribute): RequirementLevel {
  return entry.level ?? (entry.required ? 'required' : 'optional');
}

export interface AttributeFamilyState {
  readonly id: Id<'AttributeFamily'>;
  readonly marketId: MarketId;
  readonly code: string;
  readonly status: 'active' | 'archived';
  readonly createdByKind: CategoryAuthorKind;
  readonly revisionId: Id<'AttributeFamilyRevision'>;
  readonly revisionNo: number;
  /** The feature set's name per locale; empty for the seeded family. */
  readonly names: LocalizedText;
  readonly groups: readonly FamilyGroup[];
  readonly version: number;
  readonly createdAt: Temporal.Instant;
}

export type AttributeFamilyRefusal =
  | { readonly code: 'attribute-family.code-invalid' }
  | { readonly code: 'attribute-family.group-invalid' }
  | { readonly code: 'attribute-family.group-repeated' }
  | { readonly code: 'attribute-family.attribute-invalid' }
  | { readonly code: 'attribute-family.attribute-repeated' }
  | { readonly code: 'attribute-family.archived' }
  | { readonly code: 'attribute-family.default-name-required'; readonly path: string }
  | { readonly code: 'attribute-family.text-invalid'; readonly path: string }
  | { readonly code: 'attribute-family.locale-invalid' }
  | { readonly code: 'attribute-family.too-many'; readonly path: string }
  | { readonly code: 'attribute-family.level-invalid'; readonly path: string }
  | { readonly code: 'attribute-family.core-invalid'; readonly path: string }
  | { readonly code: 'attribute-family.attribute-retired'; readonly path: string }
  | { readonly code: 'attribute-family.food-facts-invalid'; readonly path: string };

/** The content an admin writes: names, and the groups in order with their attributes in order. */
export interface FeatureSetContent {
  readonly names: LocalizedText;
  readonly groups: readonly FamilyGroup[];
}

function validName(text: string): boolean {
  const length = [...text].length;
  return text === text.trim() && length >= 1 && length <= NAME_MAX && parsePlainText(text).ok;
}

function checkNames(
  names: LocalizedText,
  defaultLocale: string,
  path: string,
): AttributeFamilyRefusal | null {
  for (const [locale, text] of Object.entries(names)) {
    if (!LOCALE.test(locale)) return { code: 'attribute-family.locale-invalid' };
    if (!validName(text))
      return { code: 'attribute-family.text-invalid', path: `${path}.${locale}` };
  }
  if (names[defaultLocale] === undefined) {
    return { code: 'attribute-family.default-name-required', path: `${path}.${defaultLocale}` };
  }
  return null;
}

/**
 * The checks every admin-written revision passes (attributes plan, package A4; decisions ت۷, ت۱۰,
 * ت۱۲): the name and every group name in the default locale, groups and attributes in bounded
 * numbers, an attribute once in the set, a known level that agrees with the `required` flag, and
 * the Core group first and complete. That each code names an active definition, and the count
 * of variant attributes, are checked by the use case, which reads the definitions.
 */
export function checkFeatureSetContent(
  content: FeatureSetContent,
  defaultLocale: string,
): AttributeFamilyRefusal | null {
  const named = checkNames(content.names, defaultLocale, 'names');
  if (named !== null) return named;
  const { groups } = content;
  if (groups.length === 0 || groups.length > FEATURE_SET_GROUPS_MAX) {
    return { code: 'attribute-family.too-many', path: 'groups' };
  }
  const groupCodes = new Set<string>();
  const attributeCodes = new Set<string>();
  for (const [g, group] of groups.entries()) {
    const at = `groups[${g}]`;
    if (!CODE.test(group.groupCode)) return { code: 'attribute-family.group-invalid' };
    if (groupCodes.has(group.groupCode)) return { code: 'attribute-family.group-repeated' };
    groupCodes.add(group.groupCode);
    const groupNamed = checkNames(group.names ?? {}, defaultLocale, `${at}.names`);
    if (groupNamed !== null) return groupNamed;
    if (group.attributes.length > FEATURE_SET_GROUP_ATTRIBUTES_MAX) {
      return { code: 'attribute-family.too-many', path: `${at}.attributes` };
    }
    for (const [a, attribute] of group.attributes.entries()) {
      if (!CODE.test(attribute.code)) return { code: 'attribute-family.attribute-invalid' };
      if (attributeCodes.has(attribute.code)) {
        return { code: 'attribute-family.attribute-repeated' };
      }
      attributeCodes.add(attribute.code);
      if (RETIRED_ATTRIBUTES.includes(attribute.code)) {
        return { code: 'attribute-family.attribute-retired', path: `${at}.attributes[${a}]` };
      }
      const level = attribute.level;
      if (level === undefined || !REQUIREMENT_LEVELS.includes(level)) {
        return { code: 'attribute-family.level-invalid', path: `${at}.attributes[${a}]` };
      }
      if (attribute.required !== (level === 'required')) {
        return { code: 'attribute-family.level-invalid', path: `${at}.attributes[${a}]` };
      }
    }
  }
  if (attributeCodes.size > FEATURE_SET_ATTRIBUTES_MAX) {
    return { code: 'attribute-family.too-many', path: 'groups' };
  }
  const first = groups[0]!;
  if (first.groupCode !== FEATURE_SET_CORE_GROUP) {
    return { code: 'attribute-family.core-invalid', path: 'groups[0]' };
  }
  const coreCodes = first.attributes.map((attribute) => attribute.code);
  if (
    coreCodes.length !== FEATURE_SET_CORE_ATTRIBUTES.length ||
    FEATURE_SET_CORE_ATTRIBUTES.some((code) => !coreCodes.includes(code))
  ) {
    return { code: 'attribute-family.core-invalid', path: 'groups[0].attributes' };
  }
  for (const [a, attribute] of first.attributes.entries()) {
    if (FEATURE_SET_CORE_REQUIRED.includes(attribute.code) && attribute.level !== 'required') {
      return { code: 'attribute-family.core-invalid', path: `groups[0].attributes[${a}]` };
    }
  }
  return foodFactsRefusal(groups);
}

/**
 * The locked Food facts group (diet and allergen plan, DA1): a feature set is a food set when it
 * holds it. The group is optional; when present it comes right after Core and holds exactly the
 * Food facts attributes (their levels are the admin's to set), and no Food facts attribute sits in
 * any other group. The editor writes the group whole, so these are guards, not a form.
 */
function foodFactsRefusal(groups: readonly FamilyGroup[]): AttributeFamilyRefusal | null {
  const index = groups.findIndex((group) => group.groupCode === FOOD_FACTS_GROUP);
  for (const [g, group] of groups.entries()) {
    if (g === index) continue;
    const a = group.attributes.findIndex((entry) => FOOD_FACTS_ATTRIBUTES.includes(entry.code));
    if (a !== -1) {
      return { code: 'attribute-family.food-facts-invalid', path: `groups[${g}].attributes[${a}]` };
    }
  }
  if (index === -1) return null;
  const group = groups[index]!;
  const codes = group.attributes.map((entry) => entry.code);
  if (
    index !== 1 ||
    codes.length !== FOOD_FACTS_ATTRIBUTES.length ||
    FOOD_FACTS_ATTRIBUTES.some((code) => !codes.includes(code))
  ) {
    return { code: 'attribute-family.food-facts-invalid', path: `groups[${index}]` };
  }
  return null;
}

/** Why {@link coreUpgradeOf} cannot bring a family's groups to the current Core. */
export type CoreUpgradeRefusal =
  | { readonly code: 'core-upgrade.core-holds-other'; readonly attributeCode: string }
  | { readonly code: 'core-upgrade.too-many-groups' };

/**
 * The groups of a family brought to the current Core (core group plan, phase 3), or null when they
 * already are: the Core group first, holding exactly the Core members (in any order, each with a
 * level). A revised Core group lists them in the Core order. A member
 * found in another group moves into Core with its level; a member missing is added at its upgrade
 * level (country of origin recommended, manufacturer optional). An entry without a level (a
 * revision written before package A4) gets the upgrade level, except a required one, which stays
 * required. The brand is always required. A group left empty by the move is dropped; the other
 * groups keep their names and order. An existing Core group keeps its names. A
 * {@link RETIRED_ATTRIBUTES retired attribute} is taken out of the set, and a group it empties is
 * dropped too. Refused when the Core
 * group holds an attribute that is not a Core member (the editor never writes one) or when adding
 * the group would pass {@link FEATURE_SET_GROUPS_MAX}.
 */
export function coreUpgradeOf(
  groups: readonly FamilyGroup[],
): Result<readonly FamilyGroup[] | null, CoreUpgradeRefusal> {
  const existingCore = groups.find((group) => group.groupCode === FEATURE_SET_CORE_GROUP);
  const stray = existingCore?.attributes.find(
    (entry) => !FEATURE_SET_CORE_ATTRIBUTES.includes(entry.code),
  );
  if (stray !== undefined) {
    return err({ code: 'core-upgrade.core-holds-other', attributeCode: stray.code });
  }
  const first = groups[0];
  if (
    first !== undefined &&
    first.groupCode === FEATURE_SET_CORE_GROUP &&
    first.attributes.length === FEATURE_SET_CORE_ATTRIBUTES.length &&
    FEATURE_SET_CORE_ATTRIBUTES.every((code) =>
      first.attributes.some((entry) => entry.code === code),
    ) &&
    first.attributes.every(
      (entry) =>
        entry.level !== undefined &&
        (!FEATURE_SET_CORE_REQUIRED.includes(entry.code) || entry.level === 'required'),
    ) &&
    groups.every((group) =>
      group.attributes.every((entry) => !RETIRED_ATTRIBUTES.includes(entry.code)),
    )
  ) {
    return ok(null);
  }
  const found = new Map<string, FamilyAttribute>();
  for (const group of groups) {
    for (const entry of group.attributes) {
      if (FEATURE_SET_CORE_ATTRIBUTES.includes(entry.code)) found.set(entry.code, entry);
    }
  }
  const coreEntries = FEATURE_SET_CORE_ATTRIBUTES.map((code): FamilyAttribute => {
    const entry = found.get(code);
    const level: RequirementLevel = FEATURE_SET_CORE_REQUIRED.includes(code)
      ? 'required'
      : entry?.level !== undefined
        ? entry.level
        : entry?.required === true
          ? 'required'
          : CORE_UPGRADE_LEVEL[code]!;
    return {
      code,
      required: level === 'required',
      isVariantOption: entry?.isVariantOption ?? false,
      level,
    };
  });
  // A group the move (or a retirement) empties is dropped; one that was empty already (an admin
  // may keep one) stays.
  const rest = groups
    .filter((group) => group.groupCode !== FEATURE_SET_CORE_GROUP)
    .flatMap((group) => {
      const attributes = group.attributes.filter(
        (entry) =>
          !FEATURE_SET_CORE_ATTRIBUTES.includes(entry.code) &&
          !RETIRED_ATTRIBUTES.includes(entry.code),
      );
      return attributes.length === 0 && group.attributes.length > 0
        ? []
        : [{ ...group, attributes }];
    });
  if (rest.length + 1 > FEATURE_SET_GROUPS_MAX)
    return err({ code: 'core-upgrade.too-many-groups' });
  const core: FamilyGroup = {
    groupCode: FEATURE_SET_CORE_GROUP,
    ...(existingCore?.names !== undefined ? { names: existingCore.names } : {}),
    attributes: coreEntries,
  };
  return ok([core, ...rest]);
}

/**
 * The groups of a food set brought to the current Food facts group (diet and allergen plan, DA1),
 * or null when the set holds no such group or it is current already: right after Core, holding
 * exactly the Food facts attributes in the group's order. A member missing (the group gained a
 * field after the set was written) is added as optional; a member found elsewhere moves in; levels
 * and the group's names stay. The marker of a food set is the group itself: no second flag.
 */
export function foodFactsUpgradeOf(groups: readonly FamilyGroup[]): readonly FamilyGroup[] | null {
  const index = groups.findIndex((group) => group.groupCode === FOOD_FACTS_GROUP);
  if (index === -1) return null;
  const codes = groups[index]!.attributes.map((entry) => entry.code);
  const current =
    index === 1 &&
    codes.length === FOOD_FACTS_ATTRIBUTES.length &&
    FOOD_FACTS_ATTRIBUTES.every((code, i) => codes[i] === code) &&
    groups.every(
      (group, g) =>
        g === index ||
        group.attributes.every((entry) => !FOOD_FACTS_ATTRIBUTES.includes(entry.code)),
    );
  if (current) return null;
  const found = new Map<string, FamilyAttribute>();
  for (const group of groups) {
    for (const entry of group.attributes) {
      if (FOOD_FACTS_ATTRIBUTES.includes(entry.code)) found.set(entry.code, entry);
    }
  }
  const entries = FOOD_FACTS_ATTRIBUTES.map((code): FamilyAttribute => {
    const entry = found.get(code);
    const level: RequirementLevel =
      entry?.level ?? (entry?.required === true ? 'required' : 'optional');
    return { code, required: level === 'required', isVariantOption: false, level };
  });
  const food: FamilyGroup = {
    groupCode: FOOD_FACTS_GROUP,
    ...(groups[index]!.names !== undefined ? { names: groups[index]!.names } : {}),
    attributes: entries,
  };
  const rest = groups
    .filter((group) => group.groupCode !== FOOD_FACTS_GROUP)
    .flatMap((group) => {
      const attributes = group.attributes.filter(
        (entry) => !FOOD_FACTS_ATTRIBUTES.includes(entry.code),
      );
      return attributes.length === 0 && group.attributes.length > 0
        ? []
        : [{ ...group, attributes }];
    });
  // Core stays first when the set has it; the food group follows it.
  const [first, ...others] = rest;
  return first?.groupCode === FEATURE_SET_CORE_GROUP ? [first, food, ...others] : [food, ...rest];
}

/**
 * A family of attributes (catalog design 2.1; slice 3): groups of attribute codes with a
 * required flag. An attribute code appears once in a family. This slice creates the seeded
 * family with its first revision; that every code names a definition of the Market is checked by
 * the seed use case, which reads the definitions.
 */
export class AttributeFamily {
  readonly #state: AttributeFamilyState;

  private constructor(state: AttributeFamilyState) {
    this.#state = Object.freeze(state);
  }

  static create(input: {
    readonly id: Id<'AttributeFamily'>;
    readonly revisionId: Id<'AttributeFamilyRevision'>;
    readonly marketId: MarketId;
    readonly code: string;
    readonly names?: LocalizedText;
    readonly groups: readonly FamilyGroup[];
    readonly createdByKind: CategoryAuthorKind;
    readonly now: Temporal.Instant;
  }): Result<AttributeFamily, AttributeFamilyRefusal> {
    if (!CODE.test(input.code)) return err({ code: 'attribute-family.code-invalid' });
    const groupCodes = new Set<string>();
    const attributeCodes = new Set<string>();
    for (const group of input.groups) {
      if (!CODE.test(group.groupCode)) return err({ code: 'attribute-family.group-invalid' });
      if (groupCodes.has(group.groupCode)) return err({ code: 'attribute-family.group-repeated' });
      groupCodes.add(group.groupCode);
      for (const attribute of group.attributes) {
        if (!CODE.test(attribute.code)) return err({ code: 'attribute-family.attribute-invalid' });
        if (attributeCodes.has(attribute.code)) {
          return err({ code: 'attribute-family.attribute-repeated' });
        }
        attributeCodes.add(attribute.code);
      }
    }
    return ok(
      new AttributeFamily({
        id: input.id,
        marketId: input.marketId,
        code: input.code,
        status: 'active',
        createdByKind: input.createdByKind,
        revisionId: input.revisionId,
        revisionNo: 1,
        names: input.names ?? {},
        groups: input.groups,
        version: 1,
        createdAt: input.now,
      }),
    );
  }

  /**
   * A feature set written by an admin (package A4): active at once (nothing sells from it until
   * a category names it), revision 1, with the content checked by {@link checkFeatureSetContent}.
   */
  static createByAdmin(input: {
    readonly id: Id<'AttributeFamily'>;
    readonly revisionId: Id<'AttributeFamilyRevision'>;
    readonly marketId: MarketId;
    readonly code: string;
    readonly content: FeatureSetContent;
    readonly defaultLocale: string;
    readonly now: Temporal.Instant;
  }): Result<AttributeFamily, AttributeFamilyRefusal> {
    if (!CODE.test(input.code)) return err({ code: 'attribute-family.code-invalid' });
    const refusal = checkFeatureSetContent(input.content, input.defaultLocale);
    if (refusal !== null) return err(refusal);
    return ok(
      new AttributeFamily({
        id: input.id,
        marketId: input.marketId,
        code: input.code,
        status: 'active',
        createdByKind: 'admin',
        revisionId: input.revisionId,
        revisionNo: 1,
        names: input.content.names,
        groups: input.content.groups,
        version: 1,
        createdAt: input.now,
      }),
    );
  }

  /** A family read back from its current revision. */
  static rehydrate(state: AttributeFamilyState): AttributeFamily {
    return new AttributeFamily(state);
  }

  /**
   * The next revision with the whole content (insert-only: earlier revisions stay readable); the
   * code never changes. An archived family is not revised.
   */
  revise(input: {
    readonly revisionId: Id<'AttributeFamilyRevision'>;
    readonly content: FeatureSetContent;
    readonly defaultLocale: string;
  }): Result<AttributeFamily, AttributeFamilyRefusal> {
    if (this.#state.status === 'archived') return err({ code: 'attribute-family.archived' });
    const refusal = checkFeatureSetContent(input.content, input.defaultLocale);
    if (refusal !== null) return err(refusal);
    return ok(
      new AttributeFamily({
        ...this.#state,
        revisionId: input.revisionId,
        revisionNo: this.#state.revisionNo + 1,
        names: input.content.names,
        groups: input.content.groups,
        version: this.#state.version + 1,
      }),
    );
  }

  /**
   * The next revision with the groups brought to the current Core ({@link coreUpgradeOf}; core
   * group plan, phase 3), or null when the family already has it. Written by the system: the
   * names stay as they are, so a family written before package A4 (the seeded one, which has no
   * names) is revised too; an admin's next save asks for what the editor requires. An archived
   * family is not revised.
   */
  upgradeCore(input: {
    readonly revisionId: Id<'AttributeFamilyRevision'>;
    /** False while the Food facts definitions are not all active: a food group is then left. */
    readonly foodFactsReady?: boolean;
  }): Result<AttributeFamily | null, AttributeFamilyRefusal | CoreUpgradeRefusal> {
    if (this.#state.status === 'archived') return err({ code: 'attribute-family.archived' });
    const core = coreUpgradeOf(this.#state.groups);
    if (!core.ok) return core;
    const afterCore = core.value ?? this.#state.groups;
    const food = input.foodFactsReady === false ? null : foodFactsUpgradeOf(afterCore);
    const groups = food ?? core.value;
    if (groups === null) return ok(null);
    if (groups.length > FEATURE_SET_GROUPS_MAX)
      return err({ code: 'core-upgrade.too-many-groups' });
    return ok(
      new AttributeFamily({
        ...this.#state,
        revisionId: input.revisionId,
        revisionNo: this.#state.revisionNo + 1,
        groups,
        version: this.#state.version + 1,
      }),
    );
  }

  get state(): AttributeFamilyState {
    return this.#state;
  }
}
