import { at, closedObject, isRecord, oneOf, problem, uuid, type Problems } from './fields';
import {
  menuLinkStatus,
  parseTarget,
  type MenuLinkFacts,
  type MenuLinkStatus,
  type MenuTarget,
} from './link-targets';

// Where a slide goes (slider design v5, section 7): the shared menu targets that are inside the
// site, plus a store and a brand. Never a typed address: an outside link is closed by the owner's
// decision of 23 October, and a site path could not be checked, while a broken link must stop a
// publish. The checks and the live rule of the shared kinds are those of `link-targets.ts`. Pure.

export const SLIDER_TARGET_KINDS = [
  'site-page',
  'info-page',
  'landing-page',
  'category',
  'product',
  'seller',
  'brand',
] as const;
export type SliderTargetKind = (typeof SLIDER_TARGET_KINDS)[number];

/** The shared kinds a slide may use. */
export type SliderMenuTarget = Exclude<MenuTarget, { readonly kind: 'path' | 'external' }>;
export type SliderTarget =
  SliderMenuTarget | { readonly kind: 'seller' | 'brand'; readonly id: string };

/** Checks one target; every problem is pushed with its path. Null when there is any. */
export function parseSliderTarget(
  problems: Problems,
  path: string,
  value: unknown,
): SliderTarget | null {
  if (!isRecord(value)) {
    problem(problems, path, 'type');
    return null;
  }
  const kind = oneOf(problems, at(path, 'kind'), value.kind, SLIDER_TARGET_KINDS);
  if (kind === null) return null;
  if (kind === 'seller' || kind === 'brand') {
    if (!closedObject(problems, path, value, ['kind', 'id'])) return null;
    const id = uuid(problems, at(path, 'id'), value.id);
    return id === null ? null : { kind, id };
  }
  return parseTarget(problems, path, value) as SliderMenuTarget | null;
}

/** `live`, or why buyers cannot open it; `unknown`: its owner did not answer, so never guessed. */
export type SliderLinkStatus = MenuLinkStatus | 'seller-not-live' | 'brand-not-live';

/** The facts of one read, asked of their owners at that moment; never stored. */
export interface SliderLinkFacts extends MenuLinkFacts {
  /** The asked sellers with an open store that may sell now; null when unanswered. */
  readonly sellers: ReadonlySet<string> | null;
  /** The asked brands that are active and have a live product; null when unanswered. */
  readonly brands: ReadonlySet<string> | null;
}

/** The one rule for the editor, the publish and the buyer's read. */
export function sliderLinkStatus(target: SliderTarget, facts: SliderLinkFacts): SliderLinkStatus {
  switch (target.kind) {
    case 'seller':
      if (facts.sellers === null) return 'unknown';
      return facts.sellers.has(target.id) ? 'live' : 'seller-not-live';
    case 'brand':
      if (facts.brands === null) return 'unknown';
      return facts.brands.has(target.id) ? 'live' : 'brand-not-live';
    default:
      return menuLinkStatus(target, facts);
  }
}
