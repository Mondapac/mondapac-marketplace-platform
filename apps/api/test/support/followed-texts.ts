import { fingerprintOf } from '@mondapac/translation-kit';
import {
  partKey,
  type FollowedTexts,
  type PartTexts,
} from '../../src/platform/mail/texts/compose-mail';
import type { MailTexts } from '../../src/platform/mail/texts/mail-parts';
import { TYPED_MAILS } from '../../src/platform/mail/texts/mail-registry';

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
