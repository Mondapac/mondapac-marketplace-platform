// What the audit routes answer (`security/admin/audit-log`, docs/design/domain/platform-audit.md 10);
// instants are ISO strings. A row names the changed fields and never holds a value.

export const VIEW_PERMISSION = 'security.audit-log.view';
/** Protected: a Platform Administrator gives it to a role. */
export const EXPORT_PERMISSION = 'security.audit-log.export';
export const TEAM_VIEW_PERMISSION = 'identity.admin-account.view';
export const ACTIVITY_PATH = '/security/activity';
export const LOG_ENDPOINT = 'security/admin/audit-log';

export const VIEWS = ['all', 'people', 'system', 'money', 'access', 'views-exports'] as const;

export interface ActivityRow {
  readonly id: string;
  readonly occurredAt: string;
  readonly actor: {
    /** `account`: one this page does not name (a buyer or a person of a seller's team). */
    readonly kind: 'staff' | 'account' | 'anonymous' | 'system';
    readonly id: string | null;
    readonly name: string | null;
  };
  readonly actingAs: boolean;
  readonly action: string;
  readonly module: string;
  readonly area: string | null;
  readonly kind: string;
  readonly target: { readonly type: string; readonly id: string; readonly name: string | null };
  readonly request: string;
  readonly fields: readonly string[];
}

export interface FieldSide {
  /** `absent`: the row records no such field here. `withheld`: needs the owning module's key. */
  readonly state: 'absent' | 'hidden' | 'withheld' | 'value';
  readonly value?: unknown;
}

export interface EntryField {
  readonly name: string;
  readonly kind: string | null;
  readonly changed: boolean;
  readonly before: FieldSide;
  readonly after: FieldSide;
}

export interface ActivityEntry extends Omit<ActivityRow, 'fields'> {
  readonly fields: readonly EntryField[];
  readonly twoStep: boolean;
  readonly seal: {
    readonly epoch: number;
    readonly number: number;
    readonly sealedAt: string;
  } | null;
  /** This record included; the API stops counting at 10,001. */
  readonly sameRequest: number;
  readonly currency: string;
}

/** What the pickers of the filter panel offer. */
export interface ActivityChoices {
  readonly modules: readonly string[];
  readonly areas: readonly string[];
  readonly actions: readonly { readonly action: string }[];
  readonly targetTypes: readonly string[];
}

/** A member of the team, for the person filter. */
export interface Person {
  readonly id: string;
  readonly name: string;
}

/** The record pages an admin can open from here: the target type, the key the page asks for, and the page. */
const RECORD_PAGES: Readonly<Record<string, readonly [key: string, href: (id: string) => string]>> =
  {
    'sellers.seller': ['sellers.seller.view', (id) => `/sellers/${id}`],
    'ordering.order': ['ordering.order.view', (id) => `/orders/${id}`],
    'catalog.product': ['catalog.platform-product.edit', (id) => `/catalog/products/${id}/edit`],
    'commission-payouts.payout': ['commission-payouts.payout.view', (id) => `/payouts/${id}`],
    'identity.role': ['identity.platform-role.view', (id) => `/settings/roles/${id}`],
    'marketing.campaign': ['marketing.campaign.view', (id) => `/campaigns/${id}`],
    'promotions.promotion': ['promotions.promotion.manage', (id) => `/promotions/${id}`],
    'security.alert': ['security.centre.view', (id) => `/security/alerts/${id}`],
  };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isUuid = (text: string): boolean => UUID.test(text);

/** The page of a record, or null when there is none or the admin may not open it. */
export function recordHref(
  target: { readonly type: string; readonly id: string },
  permissionKeys: readonly string[],
): string | null {
  const page = Object.hasOwn(RECORD_PAGES, target.type) ? RECORD_PAGES[target.type] : undefined;
  if (page === undefined || !isUuid(target.id) || !permissionKeys.includes(page[0])) return null;
  return page[1](target.id);
}
