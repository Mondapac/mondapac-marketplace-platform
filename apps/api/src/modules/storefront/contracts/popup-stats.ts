import type { CallContext, Temporal } from '@mondapac/shared-kernel';

/** How often a popup was shown and used (its button) over a span of days. Approximate numbers. */
export interface PopupSpanCounts {
  readonly shown: number;
  readonly used: number;
}

/**
 * The popup numbers as the popups list reads them (popup upgrade PR 3.6). Engagement counts what
 * buyers are shown and answers here with the caller's own `CallContext` and access rule. Null: it
 * did not answer, which is never the same as "not seen".
 */
export interface PopupStatsSource {
  /** The sums of these popups from `from` to `to`, both UTC days included; a batch read. */
  countsOf(
    context: CallContext,
    popupIds: readonly string[],
    from: Temporal.PlainDate,
    to: Temporal.PlainDate,
  ): Promise<ReadonlyMap<string, PopupSpanCounts> | null>;
}

/** Nest token of the {@link PopupStatsRegistry}, provided and exported by `StorefrontModule`. */
export const POPUP_STATS = Symbol('STOREFRONT_POPUP_STATS');

/**
 * The binding of {@link PopupStatsSource}. Storefront cannot import engagement (engagement imports
 * storefront), so engagement registers itself. With no source, or one that throws, the answer is
 * null.
 */
export interface PopupStatsRegistry extends PopupStatsSource {
  register(source: PopupStatsSource): void;
  readonly bound: boolean;
}
