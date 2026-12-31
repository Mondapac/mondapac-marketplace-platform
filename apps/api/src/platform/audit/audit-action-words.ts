import { MANIFEST } from '@mondapac/translation-kit/manifest';

const PREFIX = 'admin-panel.code-words.action.';

/**
 * The English words of every audited action ("Changed a seller's commission"), by its code. They are
 * written once, in the admin panel's messages/en.json (`code-words.action`), and come here with the
 * translation manifest the API is built with, so that a search and an exported file say what the
 * screen says. test/contracts/audit-action-words.contract.spec.ts keeps them complete.
 */
export const AUDIT_ACTION_WORDS: ReadonlyMap<string, string> = new Map(
  MANIFEST.keys
    .filter(({ key }) => key.startsWith(PREFIX))
    .map(({ key, english }) => [key.slice(PREFIX.length), english]),
);
