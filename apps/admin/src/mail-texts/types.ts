import { callApi } from '../api/client.ts';
import type { PagedAnswer, PagedQuery, PagedSelection } from '../shared/paged-list/types.ts';

// The Emails list (email texts plan PR 1.6): every email the platform sends, and what became of its text.

export const EMAILS_HREF = '/settings/emails';
export const EMAILS_PATH = 'notifications/admin/mail-texts';
export const EMAILS_SAVED_KEY = 'admin.notifications.mail-texts';
export const EMAIL_TEXTS_VIEW = 'notifications.mail-text.view';
export const EMAIL_TEXTS_EDIT = 'notifications.mail-text.edit';
export const EMAIL_TEXTS_PUBLISH = 'notifications.mail-text.publish';

export const EMAIL_VIEWS = [
  'all',
  'customers',
  'sellers',
  'admins',
  'agents',
  'edited',
  'attention',
] as const;
export const EMAIL_RECIPIENTS = ['customer', 'seller', 'agent', 'admin', 'support'] as const;
export const EMAIL_TOPICS = [
  'order',
  'refund',
  'cart',
  'reviews',
  'offers',
  'points',
  'security',
  'account',
  'products',
  'certificates',
  'operations',
] as const;

export interface EmailRow {
  readonly id: string;
  readonly mail: string;
  readonly state: string | null;
  readonly name: string;
  readonly recipient: (typeof EMAIL_RECIPIENTS)[number];
  readonly topic: (typeof EMAIL_TOPICS)[number];
  /** Completes "Sent …". */
  readonly sentWhen: string;
  /** Null while the email has no parts yet. */
  readonly subject: string | null;
  readonly version: number;
  readonly editability: 'editable' | 'view-only' | 'not-yet';
  readonly isEdited: boolean;
  readonly hasDraft: boolean;
  readonly attention: readonly ('misfit' | 'default-changed' | 'translation-outdated')[];
  readonly outdatedLanguages: readonly string[] | null;
  readonly changedAt: string | null;
  readonly changedByName: string | null;
}

export interface EmailsAnswer extends PagedAnswer<EmailRow> {
  readonly isEditingOn: boolean;
  /** False: a translation that is behind is missing from the list. */
  readonly isTranslationStateKnown: boolean;
  readonly editors: readonly { readonly id: string; readonly name: string }[];
}

/** The name of an email in an address: a letter first and at least one dot, as the panel server relays it. */
export const isMailId = (mail: string): boolean =>
  mail.length <= 100 && /^[a-z][a-z0-9-]*(\.[a-z0-9-]+){1,5}$/u.test(mail);

/** The id of a stored text. */
export const isTextId = (textId: string): boolean =>
  /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(textId);

/** The page of one email in one of its states. */
export const emailTextHref = ({ mail, state }: Pick<EmailRow, 'mail' | 'state'>): string =>
  `${EMAILS_HREF}/${mail}${state === null ? '' : `?state=${encodeURIComponent(state)}`}`;

/** The page of an email by the id of its stored text: all that a notice and a System request know. */
export const emailOfTextHref = (textId: string | undefined): string =>
  textId !== undefined && isTextId(textId) ? `${EMAILS_HREF}/open/${textId}` : EMAILS_HREF;

/** The most emails one test request takes. */
export const MAX_TESTS = 10;

export type TestOutcome =
  | 'sent'
  | 'problems'
  | 'not-ready'
  | 'sender-unconfigured'
  | 'limit'
  | 'blocked'
  | 'not-sent'
  | 'unknown';

export interface TestAnswer {
  readonly mails: readonly {
    readonly mail: string;
    readonly state: string | null;
    readonly outcome: TestOutcome;
  }[];
  readonly retryAt: string | null;
}

export const canTest = ({ editability }: EmailRow): boolean => editability !== 'not-yet';

/** Something stands against the default: a text in force, or a draft. */
export const canReset = ({ editability, isEdited, hasDraft }: EmailRow): boolean =>
  editability === 'editable' && (isEdited || hasDraft);

/**
 * How an email goes back to its default. With an edited text in force the default becomes the draft, to be
 * published; without one the default is sent already, so only the draft goes.
 */
export const resetPath = ({ mail, isEdited }: EmailRow): string =>
  `${EMAILS_PATH}/${mail}/draft/${isEdited ? 'reset' : 'discard'}`;

const MAX_PAGES = 10;

/**
 * The rows of a selection as they are now, from every page: ticked rows may be on pages the list no longer
 * shows. Null when they cannot be read.
 */
export async function readSelection(
  selection: PagedSelection,
  queryString: (query: PagedQuery) => string,
): Promise<readonly EmailRow[] | null> {
  const params = new URLSearchParams(selection.kind === 'all' ? queryString(selection.query) : '');
  // The order of the code never moves, so a change by somebody else between two pages skips no row.
  params.set('sort', 'recipient');
  params.set('direction', 'asc');
  params.set('pageSize', '100');
  params.set('paging', 'pages');
  const found = new Map<string, EmailRow>();
  for (let page = 1; page <= MAX_PAGES; page += 1) {
    params.set('page', String(page));
    const answer = await callApi<EmailsAnswer>('GET', `${EMAILS_PATH}?${params.toString()}`);
    if (!answer.ok) return null;
    for (const row of answer.body.items) found.set(row.id, row);
    if (!answer.body.hasNext) break;
  }
  const rows = [...found.values()];
  if (selection.kind === 'all') return rows;
  const wanted = new Set(selection.ids);
  return rows.filter(({ id }) => wanted.has(id));
}
