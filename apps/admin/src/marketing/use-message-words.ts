import { useTranslations } from 'next-intl';
import type { EmailChannel } from './email-types.ts';

type Values = Parameters<ReturnType<typeof useTranslations>>[1];

/**
 * The words of the Emails section for one channel: a phone notification has its own under `push`
 * wherever those of an email would be wrong, and shares the rest.
 */
export function useMessageWords(channel: EmailChannel) {
  const t = useTranslations('campaigns.emails');
  return (key: string, values?: Values): string => {
    const own = `push.${key}`;
    // messages: campaigns.emails
    return t(channel === 'push' && t.has(own) ? own : key, values);
  };
}
