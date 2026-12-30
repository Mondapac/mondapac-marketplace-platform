import type { CallContext } from '@mondapac/shared-kernel';

/**
 * The words of the certificates in a language that a Market starts with (ADR-0068 decision 5): without
 * them no text of the language can be checked, so nothing is written in it. Bound to
 * `certification.addTypeLanguage`, which writes the checked-in words where a type has none; it opens
 * its own unit, so no caller may hold one open.
 */
export interface CertificateWords {
  /** True once every certificate type has its words; false also on a refusal or a fault. */
  ready(context: CallContext, language: string): Promise<boolean>;
}

export const CERTIFICATE_WORDS = Symbol('CATALOG_CERTIFICATE_WORDS');
