import { DEFAULT_TYPE_APPROVAL_RULE } from '../../domain/registry';
import type { StoredTypeApprovalRule } from '../ports/registry.repository';

/** The rule "New certificate types need a second admin" as its reads and its change answer it. */
export interface TypeApprovalRuleView {
  readonly secondAdminRequired: boolean;
  /** 0 while the Market has never changed the rule. */
  readonly version: number;
  readonly updatedAt: string | null;
  readonly updatedBy: { readonly accountId: string } | null;
}

export function typeApprovalRuleView(stored: StoredTypeApprovalRule | null): TypeApprovalRuleView {
  return stored === null
    ? {
        secondAdminRequired: DEFAULT_TYPE_APPROVAL_RULE.secondAdminRequired,
        version: 0,
        updatedAt: null,
        updatedBy: null,
      }
    : {
        secondAdminRequired: stored.secondAdminRequired,
        version: stored.version,
        updatedAt: stored.updatedAt.toString(),
        updatedBy: { accountId: stored.updatedByAccountId },
      };
}
