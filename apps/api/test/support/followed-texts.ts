import { fingerprintOf } from '@mondapac/translation-kit';
import {
  mailKey,
  partKey,
  type FollowedTexts,
  type PartTexts,
} from '../../src/platform/mail/texts/compose-mail';
import type { MailTexts } from '../../src/platform/mail/texts/mail-parts';
import {
  MAILS_WITH_PARTS,
  mailTextsOf,
  stateIdsOf,
  TYPED_MAILS,
} from '../../src/platform/mail/texts/mail-registry';

/** Translations of one mail, each made from the English that `texts` has. */
export const followingTexts = (
  mailId: string,
  { parts, phrases = [] }: MailTexts,
  messages: PartTexts,
): FollowedTexts => ({
  messages,
  follows: Object.fromEntries(
    [...parts, ...phrases].map((part) => [partKey(mailId, part), fingerprintOf(part.text)]),
  ),
});

/** Translations of any mails, made from the English in the code. */
export const followingDefaults = (messages: PartTexts): FollowedTexts => ({
  messages,
  follows: Object.assign(
    {},
    ...Object.entries(TYPED_MAILS).map(
      ([mailId, texts]) => followingTexts(mailId, texts, {}).follows,
    ),
  ) as PartTexts,
});

/** Every mail of the registry in a pretended language: its English with the code in front. */
export const translatedMails = (language: string): FollowedTexts => {
  const messages: Record<string, string> = {};
  const follows: Record<string, string> = {};
  for (const id of MAILS_WITH_PARTS) {
    for (const stateId of stateIdsOf(id)) {
      const { parts, phrases = [] } = mailTextsOf(id, stateId)!;
      for (const part of [...parts, ...phrases]) {
        const key = partKey(mailKey(id, stateId), part);
        messages[key] = `[${language}] ${part.text}`;
        follows[key] = fingerprintOf(part.text);
      }
    }
  }
  return { messages, follows };
};
