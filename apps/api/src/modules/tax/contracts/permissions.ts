import { declarePermissions, definePermission } from '../../../platform/authz';

// The permission catalogue of tax. The rate versions decide how much tax a customer is charged, so
// changing them is a protected platform key (only the Platform Administrator holds it by
// definition); so is reading them, which keeps the default roles (and their seed) unchanged.

/** See the Market's rate versions and which one is in force. The key keeps its first name. */
export const TAX_STRATEGY_VIEW = definePermission('tax', {
  key: 'tax.strategy.view',
  scope: 'platform',
  protected: true,
});

/** Prepare, schedule and cancel rate versions. Scheduling and cancelling also take a two-step code. */
export const TAX_STRATEGY_MANAGE = definePermission('tax', {
  key: 'tax.strategy.manage',
  scope: 'platform',
  protected: true,
});

/** Read the tax adviser's answers and download the letters: they name a person. */
export const TAX_ADVISER_ANSWER_VIEW = definePermission('tax', {
  key: 'tax.adviser-answer.view',
  scope: 'platform',
  protected: true,
});

/** Prepare, record and withdraw an answer. Recording and withdrawing also take a two-step code. */
export const TAX_ADVISER_ANSWER_MANAGE = definePermission('tax', {
  key: 'tax.adviser-answer.manage',
  scope: 'platform',
  protected: true,
});

/** Read whether Mondapac itself is registered, with the periods and who recorded them. */
export const TAX_OWN_REGISTRATION_VIEW = definePermission('tax', {
  key: 'tax.own-registration.view',
  scope: 'platform',
  protected: true,
});

/** Prepare, record and withdraw a period. Recording and withdrawing also take a two-step code. */
export const TAX_OWN_REGISTRATION_MANAGE = definePermission('tax', {
  key: 'tax.own-registration.manage',
  scope: 'platform',
  protected: true,
});

export const TAX_PERMISSIONS = declarePermissions('tax', [
  TAX_ADVISER_ANSWER_MANAGE,
  TAX_ADVISER_ANSWER_VIEW,
  TAX_OWN_REGISTRATION_MANAGE,
  TAX_OWN_REGISTRATION_VIEW,
  TAX_STRATEGY_MANAGE,
  TAX_STRATEGY_VIEW,
]);
