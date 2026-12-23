import { useDocumentCommand, type DocumentProblem } from '../document-command.ts';
import type { FooterAdminView } from './footer-form.ts';

export type FooterProblem = DocumentProblem;

/** The codes that mean the footer changed under the editor: the page is read again. */
export const STALE_CODES: ReadonlySet<string> = new Set(['storefront.conflict']);

/** The footer's writes; see {@link useDocumentCommand}. */
export const useFooterCommand = (csrfToken: string) =>
  useDocumentCommand<FooterAdminView>(csrfToken);
