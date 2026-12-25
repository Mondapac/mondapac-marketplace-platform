import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { TranslatorAccess } from '../../domain/translator-scope';

/**
 * What the asking account may translate, read before the unit of every use case that shows or writes a
 * translation to a person. Reads committed state each time; any doubt answers no access.
 */
export interface TranslatorAccessReader {
  accessOf(context: CallContext): Promise<TranslatorAccess>;
  /**
   * The account's scope alone, for a use case whose own rule already lets a colleague see the texts
   * (the staff preview): without a scope row, everything.
   */
  limitOf(context: CallContext): Promise<TranslatorAccess>;
}

export const TRANSLATOR_ACCESS = Symbol('TRANSLATOR_ACCESS');

/**
 * Whether the asking admin manages the Market's languages: the only accounts that translate without a
 * scope. Seeing the languages is not enough, because the default Viewer role may do that.
 */
export interface LanguageManagerCheck {
  managesLanguages(context: CallContext, accountId: Id<'Account'>): Promise<boolean>;
}

export const LANGUAGE_MANAGER_CHECK = Symbol('LANGUAGE_MANAGER_CHECK');
