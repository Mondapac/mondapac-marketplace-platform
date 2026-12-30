import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { DraftDoubt } from '@mondapac/translation-kit';
import type { LanguageSurface, PanelSurface } from '../../domain/surfaces';
import type { KeyKind } from '../../domain/translation';

/** One language that a Market starts with, and the surfaces it is published on. */
export interface SeededLanguage {
  readonly language: string;
  readonly surfaces: readonly LanguageSurface[];
}

/** The look at the pages that the release's authors did, instead of an admin of the Market. */
export interface ReleaseCheck {
  readonly name: string;
  readonly at: Temporal.Instant;
  /** The panels whose pages were looked at, per language. No other panel is published by the seed. */
  readonly panels: readonly { readonly language: string; readonly surface: PanelSurface }[];
}

/** The languages that a Market starts with, by the owner's order. */
export interface MarketLanguageSeed {
  /** The order's name (`domain/owner-order.ts`). */
  readonly order: string;
  /** The owner said that the site's languages go live before the legal pages are published. */
  readonly beforeLegalPages: boolean;
  readonly releaseCheck: ReleaseCheck | null;
  /** In the order in which they are loaded. */
  readonly languages: readonly SeededLanguage[];
}

/** A text that comes with the release, written by a model. */
export interface SeededText {
  readonly text: string;
  readonly model: string;
  readonly run: string;
  readonly doubts: readonly DraftDoubt[];
  /** A specialist human translator should look at it later. */
  readonly review: boolean;
}

/** The texts of one language and one kind of key. */
export interface SeededTexts {
  /** The text of this key for this English; null when the release has none. */
  find(key: string, fingerprint: string): SeededText | null;
}

/** What the release brings (`config/language-seed`). */
export interface LanguageSeedSource {
  /** Null: the Market starts with its default language alone. */
  forMarket(market: MarketContext): MarketLanguageSeed | null;
  /** Read when it is needed and not kept: a file holds up to some megabytes. */
  texts(language: string, kind: KeyKind): SeededTexts;
}

export const LANGUAGE_SEED_SOURCE = Symbol('LANGUAGE_SEED_SOURCE');
