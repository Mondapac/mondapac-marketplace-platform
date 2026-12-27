import type { TermsBlock } from './seller-terms.ts';

// The shapes of the sellers `my-file` answers that the setup pages read (apps/api sellers
// presentation, my-file.dto.ts). Fields the pages do not use are left out.

export type MissingPart =
  | 'storeName'
  | 'businessName'
  | 'phone'
  | 'taxRegistration'
  | 'activity'
  | 'address'
  | 'timezone'
  | 'identifier'
  | 'slug';

export type RegisterResult = 'matched' | 'not-matched' | 'could-not-be-checked';

export interface ZoneState {
  readonly operatingTimezone: string;
  readonly timezoneSource: string;
  readonly addressTimezone: string;
}

export type SellerStatus =
  | 'details-incomplete'
  | 'outside-service-area'
  | 'ready-to-submit'
  | 'awaiting-review'
  | 'changes-needed'
  | 'not-approved'
  | 'approved'
  | 'suspended'
  | 'file-check-needed';

/** One detail a reviewer asked to change. Part and reason are codes; a newer API may know more. */
export interface RequestedChange {
  readonly part: string;
  readonly reason: string;
  /** The reviewer's own text, plain text; the API sends it to the Seller Owner only. */
  readonly note: string | null;
  /** Whether the draft has another value than the one sent; left out by an older API. */
  readonly changed?: boolean;
}

export interface MyFile {
  readonly version: number;
  readonly status: SellerStatus;
  /**
   * Whether a rejected seller may apply again; null for any other seller. Left out by an older API,
   * whose rejected seller reads `changes-needed` while it may.
   */
  readonly mayApplyAgain?: boolean | null;
  /**
   * What the reviewer asked to change since the last submission; null when nothing is asked, and left
   * out by an older API.
   */
  readonly changesRequested?: {
    readonly requestedAt: string;
    readonly changes: readonly RequestedChange[];
  } | null;
  readonly submission: {
    readonly revisionNo: number;
    readonly submittedAt: string;
    /** By when it is answered; null when no time was promised. Left out by an older API, as `reviewLate`. */
    readonly reviewDueAt?: string | null;
    /** That time has passed, on the server's clock. */
    readonly reviewLate?: boolean;
  } | null;
  readonly latestWithdrawal: {
    readonly cause: string;
    readonly byKind: string;
    readonly at: string;
  } | null;
  readonly draftComplete: boolean;
  readonly missing: readonly MissingPart[];
  readonly general: {
    readonly storeName: string | null;
    readonly businessName: string | null;
    /** The name was filled in from the official register; left out by an older API. */
    readonly businessNameFromRegister?: boolean;
    readonly phone: string | null;
    readonly contactEmail: string | null;
  };
  /** The GST answer; null while it is not given. */
  readonly taxRegistration: {
    readonly registered: boolean;
    /** `YYYY-MM-DD`; null for a no. */
    readonly effectiveFrom: string | null;
  } | null;
  readonly address: Readonly<Record<string, string>> | null;
  readonly registeredAddress: Readonly<Record<string, string>> | null;
  readonly serviceArea: { readonly code: string; readonly sellerOnboardingEnabled: boolean } | null;
  readonly outsideServiceArea: boolean | null;
  readonly timezone: ZoneState | null;
  readonly slug: string | null;
  readonly identifier: { readonly value: string; readonly display: string } | null;
  readonly registerResult: RegisterResult | null;
  readonly zoneOptions: readonly string[];
}

export interface DraftSaved {
  readonly version: number;
  readonly draftComplete: boolean;
  readonly missing: readonly MissingPart[];
}

export interface AddressSaved extends DraftSaved {
  readonly serviceArea: MyFile['serviceArea'];
  readonly outsideServiceArea: boolean;
  readonly timezone: ZoneState | null;
  readonly zoneOptions: readonly string[];
}

/** The business the official register holds under the saved number. */
export interface RegisterName {
  readonly name: string;
  readonly entityKind: 'individual' | 'organisation' | null;
}

export interface IdentifierSaved extends DraftSaved {
  readonly registerResult: RegisterResult | null;
  /** To be confirmed by the seller; null when the Market shows none. Left out by an older API. */
  readonly registerName?: RegisterName | null;
}

/** The answer to "Yes, this is my business". Only `confirmed` filled the name in. */
export interface RegisterNameConfirmed extends DraftSaved {
  readonly result: 'confirmed' | 'shown' | 'no-name' | 'not-matched' | 'could-not-be-checked';
  readonly registerName: RegisterName | null;
}

export interface FormDescriptors {
  readonly address: {
    readonly fields: readonly {
      readonly key: string;
      readonly labelKey: string;
      readonly required: boolean;
      readonly maxLength: number;
    }[];
    readonly postcodeField: string;
    readonly regionField: string | null;
    readonly postcodePattern: string;
    readonly regions: readonly string[];
  };
  readonly timezones: Readonly<Record<string, readonly string[]>>;
  readonly phone: { readonly maxLength: number };
  readonly identifier: {
    readonly scheme: string;
    readonly labelKey: string;
    readonly required: boolean;
    readonly maxLength: number;
    /** The seller is shown the registered name and confirms it; left out by an older API. */
    readonly showsRegisteredName?: boolean;
  };
  /** The Market's claim words, for the store name and its address; left out by an older API. */
  readonly claimWords?: readonly string[];
}

export type SlugCheck = { readonly code: string; readonly slug?: string };

/** One business activity the seller may choose (`GET catalog/own/business-activities`). */
export interface ActivityChoice {
  readonly id: string;
  readonly code: string;
  readonly names: Readonly<Record<string, string>>;
}

export interface ActivityChoices {
  readonly items: readonly ActivityChoice[];
  readonly defaultLocale: string;
}

/** The seller's own request and what an admin assigned (`GET sellers/my-file/activities`). */
export interface MyActivities {
  readonly requested: {
    readonly mainActivityId: string;
    readonly extraActivityIds: readonly string[];
    readonly requestedAt: string;
  } | null;
  readonly assigned: {
    readonly mainActivityId: string | null;
    readonly extraActivityIds: readonly string[];
  };
}

/** The most extra activities beside the main one (the API's own bound). */
export const MAX_EXTRA_ACTIVITIES = 9;

/** What the seller agrees to on the review step, each with the version on show (VER-11). */
export interface SubmitDocuments {
  readonly sellerTerms: {
    readonly versionNo: number;
    readonly publishedAt: string;
    readonly blocks: readonly TermsBlock[];
  };
  readonly licenceStatement: { readonly versionNo: number; readonly text: string };
  readonly detailsStatement: { readonly versionNo: number; readonly text: string };
}
