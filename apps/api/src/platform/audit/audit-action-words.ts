import { MANIFEST } from '@mondapac/translation-kit/manifest';

/** English words of the admin panel under one prefix of their keys, by the rest of the key. */
const wordsUnder = (prefix: string): ReadonlyMap<string, string> =>
  new Map(
    MANIFEST.keys
      .filter(({ key }) => key.startsWith(prefix))
      .map(({ key, english }) => [key.slice(prefix.length), english]),
  );

/**
 * The English words of every audited action ("Changed a seller's commission"), by its code. They are
 * written once, in the admin panel's messages/en.json (`code-words.action`), and come here with the
 * translation manifest the API is built with, so that a search and an exported file say what the
 * screen says. test/contracts/audit-action-words.contract.spec.ts keeps them complete.
 */
export const AUDIT_ACTION_WORDS: ReadonlyMap<string, string> = wordsUnder(
  'admin-panel.code-words.action.',
);

/** The other words of an exported file of the audit log: those of the Activity page itself. */
export const AUDIT_LOG_WORDS = {
  targetType: wordsUnder('admin-panel.code-words.target-type.'),
  field: wordsUnder('admin-panel.code-words.audit-field.'),
  area: wordsUnder('admin-panel.code-words.audit-area.'),
  module: wordsUnder('admin-panel.activity-log.module.'),
  /** `staff.note`, `account.name`, `acting-as`. */
  actor: wordsUnder('admin-panel.activity-log.actor.'),
} as const;
