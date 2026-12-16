import { declarePermissions, definePermission } from '../../../platform/authz';

// The permission catalogue of agents (ADR-0045 decision 6). Phase 2 B1, part 3a: the join codes.
// The other admin keys of the module (agents, rates, referrals, statements, conversation) come with
// the phases that use them.

/**
 * Issue a join code for one email (with its agent invitation) and revoke one. Protected: only the
 * Platform Administrator holds it unless a senior custom role is given it, with the admin second
 * factor. Issuing also spends a fresh two-step code (`agents.join-code.issue`); revoking only
 * takes access away and needs none.
 */
export const AGENTS_CODES_ISSUE = definePermission('agents', {
  key: 'agents.codes.issue',
  scope: 'platform',
  protected: true,
});

export const AGENTS_PERMISSIONS = declarePermissions('agents', [AGENTS_CODES_ISSUE]);
