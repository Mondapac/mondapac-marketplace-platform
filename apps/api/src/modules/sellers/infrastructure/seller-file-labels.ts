import { fieldLabel, hashPurpose, type FieldLabel } from '../../../platform/subject-keys/labels';
import type { SealedField } from '../domain/sealed';

/** The label of `business_file_revisions.content_ciphertext` (data design 4.2). */
export const REVISION_CONTENT_LABEL = fieldLabel('sellers.business-file-revision.content');

/** The label of `change_request_marks.note_ciphertext` (ADR-0071 decision 1.4). */
export const CHANGE_NOTE_LABEL = fieldLabel('sellers.change-request.note');

/** The hash purpose of `business_file_revisions.content_hash` (sellers design 2.4 rule 2). */
export const REVISION_CONTENT_HASH_PURPOSE = hashPurpose('sellers.business-file.content');

/** The hash purpose of `register_checks.shown_name_hash` (ADR-0071 decision 3.4). */
export const SHOWN_REGISTER_NAME_HASH_PURPOSE = hashPurpose('sellers.register-check.shown-name');

/**
 * The field labels of the draft's ciphertext columns (sellers data design 4.2; PF 4 row 3):
 * `sellers.seller-file.<field>`. Each is bound into its ciphertext, so a value copied to another
 * column, or to another seller's row, does not decrypt. Constants of this module, never built
 * from input; changing one makes every stored value of its column unreadable.
 */
export const SELLER_FILE_LABELS: Readonly<Record<SealedField, FieldLabel>> = Object.freeze({
  'business-name': fieldLabel('sellers.seller-file.business-name'),
  phone: fieldLabel('sellers.seller-file.phone'),
  'contact-email': fieldLabel('sellers.seller-file.contact-email'),
  address: fieldLabel('sellers.seller-file.address'),
  'registered-address': fieldLabel('sellers.seller-file.registered-address'),
  identifier: fieldLabel('sellers.seller-file.identifier'),
});

/** The label of `store_profile_revisions.content_ciphertext` (data design 3.8; slice 12 part 2). */
export const STORE_PROFILE_CONTENT_LABEL = fieldLabel('sellers.store-profile-revision.content');

/** The hash purpose of `store_profile_revisions.content_hash` (sellers design 8.1). */
export const STORE_PROFILE_CONTENT_HASH_PURPOSE = hashPurpose('sellers.store-profile.content');

/** The label of `reason_ciphertext` of a tax registration draft and change (ADR-0073 decision 10). */
export const TAX_REGISTRATION_REASON_LABEL = fieldLabel('sellers.tax-registration.reason');

/** The label of `tax_evidence_files.data_key_envelope`: the wrapped key of one evidence file. */
export const TAX_EVIDENCE_DATA_KEY_LABEL = fieldLabel('sellers.tax-evidence.data-key');

/** The label of `area_waiting_entries.email_ciphertext`; the subject is the entry's own id. */
export const AREA_WAITING_EMAIL_LABEL = fieldLabel('sellers.area-waiting-entry.email');
