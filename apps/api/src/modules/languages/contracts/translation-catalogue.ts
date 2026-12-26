/** The Reviewed texts of a Published language of the Market, as other modules read them. */
export interface TranslationCatalogue {
  readonly language: string;
  /** Moves when a Reviewed text changes; changes seconds apart share one version. */
  readonly version: number;
  /** Reviewed texts by key; a key with no entry shows its English. */
  readonly messages: Readonly<Record<string, string>>;
  /**
   * The fingerprint of the English that each text of a mail follows, by key. A mail uses a text only while
   * its English in force has this fingerprint (email texts plan PR 1.3).
   */
  readonly follows: Readonly<Record<string, string>>;
}
