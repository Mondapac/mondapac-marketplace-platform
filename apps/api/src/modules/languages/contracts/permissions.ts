import { declarePermissions, definePermission } from '../../../platform/authz';

// The permission catalogue of languages (ADR-0057 decision 7; design section 6.5). The language
// keys guard the Market's buyer languages (Settings › Languages); the translation keys guard the
// translation store (build phase 5 onwards). An outside translator's account gets only the two
// translation keys.

/** See the Market's buyer languages, their states, the gate and the history. */
export const LANGUAGES_LANGUAGE_VIEW = definePermission('languages', {
  key: 'languages.language.view',
  scope: 'platform',
  protected: false,
});

/**
 * Add, publish, turn off and remove a buyer language of the Market. Protected: only the Platform
 * Administrator holds it unless a senior custom role is given it, with the admin second factor.
 * Publishing also spends a fresh two-step code (`languages.language.publish`); turning off needs
 * none, takes a reason and alerts the other holders of this key (owner decision Q3, 5 Dec 2026).
 */
export const LANGUAGES_LANGUAGE_MANAGE = definePermission('languages', {
  key: 'languages.language.manage',
  scope: 'platform',
  protected: true,
});

/** Write and save translations of ordinary texts; export and import the translator file. */
export const LANGUAGES_TRANSLATION_EDIT = definePermission('languages', {
  key: 'languages.translation.edit',
  scope: 'platform',
  protected: false,
});

/**
 * Approve sensitive translations (claim words, sensitive panel texts) written by someone else, and sign the
 * native reviewer sign-off of a language.
 */
export const LANGUAGES_TRANSLATION_APPROVE = definePermission('languages', {
  key: 'languages.translation.approve',
  scope: 'platform',
  protected: false,
});

export const LANGUAGES_PERMISSIONS = declarePermissions('languages', [
  LANGUAGES_LANGUAGE_VIEW,
  LANGUAGES_LANGUAGE_MANAGE,
  LANGUAGES_TRANSLATION_EDIT,
  LANGUAGES_TRANSLATION_APPROVE,
]);
