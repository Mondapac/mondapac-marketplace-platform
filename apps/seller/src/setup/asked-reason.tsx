import { useTranslations } from 'next-intl';
import type { RequestedChange } from './types.ts';

/** Why a part has to change: the prepared reason in words, and the reviewer's own text. */
export function AskedReason({ change }: { readonly change: RequestedChange }) {
  const t = useTranslations('sellers.asked');
  const { part, reason, note } = change;
  // `other` says nothing on its own: the reviewer's text is the reason. A newer API may know more.
  // messages: sellers.asked.reason
  const known = reason !== 'other' && t.has(`reason.${reason}`);
  const key =
    part === 'identifier'
      ? 'reason-identifier'
      : known
        ? `reason.${reason}`
        : note === null
          ? 'reason-none'
          : null;
  return (
    <>
      {key === null ? null : <p>{t(key)}</p>}
      {note === null ? null : (
        <p className="break-words whitespace-pre-wrap">
          <span className="font-medium">{t('note')}</span> <bdi>{note}</bdi>
        </p>
      )}
    </>
  );
}
