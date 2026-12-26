import type { Id } from '@mondapac/shared-kernel';
import {
  acceptedValue,
  findDefinition,
  TAX_DIFFERENCE_DAYS_CODE,
  TAX_SECOND_ADMIN_CODE,
} from './definitions';

// "Second admin required" and the days to settle a difference (ADR-0073 decisions 6.2 and 10; tax
// section PR 1.1). Pure rules, shared with the modules that own a sensitive tax change.

/** The rule in force for one decision, as the asking module reads it before its unit. */
export interface TaxSecondAdminRule {
  /** True also when the setting cannot be read. */
  readonly required: boolean;
  /**
   * The admins who count, when the rule is on: Platform Administrators who have held the role long
   * enough. Empty when they cannot be read, so nobody approves.
   */
  readonly admins: readonly Id<'Account'>[];
}

export type TaxSecondAdminIssue =
  /** The admin who proposed the change cannot approve it. */
  | 'tax.second-admin-required'
  /** The proposer or the approver has not held the role long enough to count. */
  | 'tax.second-admin-waiting'
  /** The change has no proposal another admin could approve. */
  | 'tax.second-admin-no-step';

/**
 * What stops `approver` from approving, or null. `proposer` is null for a change without a proposal
 * step. Both admins must count: one admin who makes a second account must not pass either way round.
 */
export function secondAdminIssue(
  rule: TaxSecondAdminRule,
  approver: Id<'Account'>,
  proposer: Id<'Account'> | null,
): TaxSecondAdminIssue | null {
  if (!rule.required) return null;
  if (proposer === null) return 'tax.second-admin-no-step';
  if (proposer === approver) return 'tax.second-admin-required';
  return rule.admins.includes(approver) && rule.admins.includes(proposer)
    ? null
    : 'tax.second-admin-waiting';
}

/** Whether a stored value means "required"; a missing row is the default, anything odd is on. */
export const secondAdminRequired = (stored: string | null): boolean =>
  valueInForce(TAX_SECOND_ADMIN_CODE, stored) !== 'off';

/** The days a new deadline gets; a value that is not allowed counts as 0. */
export const differenceDays = (stored: string | null): number =>
  Number(valueInForce(TAX_DIFFERENCE_DAYS_CODE, stored));

/** The value in force for a stored one: the default without a row, the safe value for an odd one. */
export function valueInForce(code: string, stored: string | null): string {
  const definition = findDefinition(code)!;
  if (stored === null) return definition.defaultValue;
  return acceptedValue(definition, stored) ?? definition.safeValue;
}

/** What the two-step code of a proposal is given for: this row, at the version it was made on. */
export const taxProposalSubject = (proposal: {
  readonly id: Id<'TaxSettingProposal'>;
  readonly seenVersion: number;
}): string => `${proposal.id}:${proposal.seenVersion}`;
