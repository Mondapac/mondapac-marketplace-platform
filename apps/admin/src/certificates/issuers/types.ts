// Answers of GET certification/admin/issuers (apps/api certification registry.dto.ts).

export const ISSUER_VIEW_PERMISSION = 'certification.issuer.view';
export const ISSUER_EDIT_PERMISSION = 'certification.issuer.edit';
export const API_ISSUERS = 'certification/admin/issuers';
export const PAGE_SIZE = 25;
export const NAME_MAX = 200;
export const ACCREDITATION_MAX = 64;
export const CONFIRMED_BY_MAX = 120;
export const REFERENCE_MAX = 300;
export const REASON_MAX = 500;
export const CONTACT_MAX = 255;
/** Contacts of one issuer in use at a time (the API refuses one more). */
export const CONTACTS_MAX = 20;
export const CONTACT_KINDS = ['email-domain', 'phone', 'web-page'] as const;
export type ContactKind = (typeof CONTACT_KINDS)[number];

/** The issuers page with its filters in the address; a filter that is off is left out. */
export function issuersPath(filters: {
  readonly state?: string | null;
  readonly type?: string | null;
  readonly after?: string | null;
}): string {
  const query = new URLSearchParams();
  for (const key of ['type', 'state', 'after'] as const) {
    const value = filters[key];
    if (value !== null && value !== undefined) query.set(key, value);
  }
  const text = query.toString();
  return text === '' ? '/certificates/issuers' : `/certificates/issuers?${text}`;
}

export const ISSUER_STATES = ['proposed', 'active', 'closed-to-new', 'derecognised'] as const;
export type IssuerState = (typeof ISSUER_STATES)[number];

export interface IssuerRow {
  readonly issuerId: string;
  readonly typeId: string;
  readonly typeCode: string;
  readonly displayName: string;
  readonly accreditationNumber: string | null;
  readonly state: IssuerState;
  readonly version: number;
  readonly stateChangedAt: string;
}

export interface IssuerPage {
  readonly items: readonly IssuerRow[];
  readonly nextAfterId: string | null;
}

export interface ProposalAction {
  readonly allowed: boolean;
  readonly code?: string;
}

/** A reactivation waiting for a second admin (the fields the card shows). */
export interface Proposal {
  readonly id: string;
  readonly proposedAt: string;
  readonly state: string;
  /** The version the proposal was read at; sent with approve, reject and withdraw. */
  readonly version: number;
  readonly reason?: { readonly state: string; readonly text?: string } | null;
  readonly actions: {
    readonly approve: ProposalAction;
    readonly reject: ProposalAction;
    readonly withdraw: ProposalAction;
  };
}

/** A registered contact in use: the only ones a reviewer confirms a certificate through. */
export interface IssuerContact {
  readonly contactId: string;
  readonly kind: ContactKind;
  readonly value: string;
}

export interface IssuerDetail extends IssuerRow {
  readonly stateChangedByKind: 'admin' | 'seed';
  readonly expertReferenceRecorded: boolean;
  /** Approved certificates naming this issuer now. */
  readonly affectedCertificates: number;
  /** Absent from an API older than this screen: the card is then left out. */
  readonly contacts?: readonly IssuerContact[];
  readonly pendingReactivation: Proposal | null;
  readonly createdAt: string;
}

export interface ExpertReference {
  readonly confirmedBy: string;
  readonly reference: string;
}

export interface ExpertReferenceView {
  readonly issuerId: string;
  readonly current: ExpertReference | null;
  /** The new reference of a pending reactivation, which the second admin approves. */
  readonly pendingReactivation?: {
    readonly proposalId: string;
    readonly expertApproval: ExpertReference;
  } | null;
}

/** A certificate type the Market has, from certification/admin/types. */
export interface TypeChoice {
  readonly typeId: string;
  readonly code: string;
  readonly names: Readonly<Record<string, string>>;
}
