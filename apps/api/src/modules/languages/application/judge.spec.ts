import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fingerprintOf } from '@mondapac/translation-kit';
import { MANIFEST } from '@mondapac/translation-kit/manifest';
import { MAIL_KEY_MOVES } from '../../../platform/mail/texts/body-carry-over';
import { partKey } from '../../../platform/mail/texts/compose-mail';
import type { MailTexts } from '../../../platform/mail/texts/mail-parts';
import { TYPED_MAILS } from '../../../platform/mail/texts/mail-registry';
import {
  MAIL_RULE_LANGUAGES,
  mailTranslationProblems,
} from '../../../platform/mail/texts/translation-rules';
import { SUPPORTED_LANGUAGES } from '../domain/supported-languages';

// The rules of the mails' translations beside what the platform really has (email texts plan PR 1.3).

it('has words of its own for every language that a Market can add', () => {
  const added = SUPPORTED_LANGUAGES.map(({ code }): string => code).filter((c) => c !== 'en');
  expect([...MAIL_RULE_LANGUAGES].sort()).toEqual(added.sort());
});

describe('a normal translation', () => {
  /** The English of every mail text by key: the mails with typed parts, and the others. */
  const english = new Map([
    ...MANIFEST.keys.filter(({ kind }) => kind === 'email').map((k) => [k.key, k.english] as const),
    ...Object.entries<MailTexts>(TYPED_MAILS).flatMap(([mailId, { parts, phrases = [] }]) =>
      [...parts, ...phrases].map((part) => [partKey(mailId, part), part.text] as const),
    ),
  ]);
  const read = (file: string) =>
    JSON.parse(readFileSync(join(__dirname, '../../../../../..', file), 'utf8')) as unknown;
  const refused = (language: string, texts: readonly (readonly [string, string])[]) =>
    texts.flatMap(([key, text]) => {
      const problems = mailTranslationProblems(language, english.get(key)!, text);
      return problems.length === 0 ? [] : [{ language, key, text, problems }];
    });

  it.each(['fa', 'ar'])('passes, as the waiting drafts show (%s)', (language) => {
    const { languages } = read('scripts/ops-data/translations/draft-fa-ar.json') as {
      readonly languages: Readonly<Record<string, readonly (readonly [string, string, string])[]>>;
    };
    const texts = languages[language]!.flatMap(([key, fingerprint, text]) => {
      // A body from before the typed parts, cut as the key sync cuts it.
      const move = MAIL_KEY_MOVES.find(
        (each) => each.from === key && each.fingerprint === fingerprint,
      );
      if (move !== undefined) return [...(move.split(text) ?? [])];
      const own = english.get(key);
      return own !== undefined && fingerprintOf(own) === fingerprint ? [[key, text] as const] : [];
    });
    expect(texts.length).toBeGreaterThan(100);
    expect(refused(language, texts)).toEqual([]);
  });

  it('passes, as the Persian buyer mails show', () => {
    const { old, byHand } = read('apps/api/test/fixtures/buyer-mail-bodies-fa.json') as Record<
      'old' | 'byHand',
      Readonly<Record<string, string>>
    >;
    const texts = [
      ...Object.entries(byHand),
      ...MAIL_KEY_MOVES.flatMap(({ from, split }) => [...(split(old[from] ?? '') ?? [])]),
    ];
    expect(texts.length).toBeGreaterThan(100);
    expect(refused('fa', texts)).toEqual([]);
  });
});
