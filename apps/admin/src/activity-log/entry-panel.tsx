'use client';

import {
  Badge,
  Banner,
  Button,
  DataList,
  LinkButton,
  LoadError,
  SidePanel,
  Spinner,
  type DataListRow,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { callApi } from '../api/client.ts';
import { useAuditValueText } from '../audit/audit-value.ts';
import { useAuditFieldWords } from '../audit/audit-field-words.ts';
import { useAuditActionWords, useAuditTargetWords } from '../audit/audit-words.ts';
import { zoneLabel } from '../shared/format.ts';
import { dateFormat, numberFormat } from '../shared/intl.ts';
import { LOG_ENDPOINT, recordHref, type ActivityEntry, type EntryField } from './types.ts';
import { recordName, useActorWords, useCodeName } from './use-activity-words.ts';

/** A free text a person wrote is never in the audit; the row only says that there is one. */
const REASON_FLAGS: ReadonlySet<string> = new Set(['reasonGiven', 'reasonTextGiven', 'noteGiven']);
const REQUEST_CAP = 10_000;

type Failure = 'gone' | 'denied' | 'throttled' | 'failed';

export interface EntryPanelProps {
  /** The opened record; null: closed. */
  readonly entryId: string | null;
  readonly zone: string;
  readonly permissionKeys: readonly string[];
  readonly onClose: () => void;
  /** Shows the list with these filters in place of its own, over all time. */
  readonly onShow: (filters: Readonly<Record<string, string>>) => void;
}

/** One record of the audit beside the list it was opened from: who, when, on what, and each change. */
export function EntryPanel({ entryId, onClose, ...body }: EntryPanelProps) {
  const t = useTranslations('activity-log.entry');
  const actionWords = useAuditActionWords();
  const [entry, setEntry] = useState<ActivityEntry | null>(null);
  const shown = entry?.id === entryId ? entry : null;
  return (
    <SidePanel
      open={entryId !== null}
      onClose={onClose}
      title={shown === null ? t('title') : actionWords(shown.action)}
      closeLabel={t('close')}
    >
      {entryId === null ? null : (
        <EntryBody key={entryId} entryId={entryId} entry={shown} onEntry={setEntry} {...body} />
      )}
    </SidePanel>
  );
}

function EntryBody({
  entryId,
  entry,
  onEntry,
  zone,
  permissionKeys,
  onShow,
}: Omit<EntryPanelProps, 'entryId' | 'onClose'> & {
  readonly entryId: string;
  readonly entry: ActivityEntry | null;
  readonly onEntry: (entry: ActivityEntry) => void;
}) {
  const t = useTranslations('activity-log.entry');
  const [failure, setFailure] = useState<Failure | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    void callApi<ActivityEntry>('GET', `${LOG_ENDPOINT}/${entryId}`).then((result) => {
      if (!live) return;
      if (result.ok) {
        onEntry(result.body);
        return;
      }
      const { status } = result.failure;
      if (status === 401) window.location.assign('/session-ended');
      else if (status === 404) setFailure('gone');
      else if (status === 403) setFailure('denied');
      else setFailure(status === 429 ? 'throttled' : 'failed');
    });
    return () => {
      live = false;
    };
  }, [entryId, onEntry, attempt]);

  if (failure === 'failed') {
    return (
      <LoadError
        className=""
        message={t('failed')}
        retryLabel={t('retry')}
        onRetry={() => {
          setFailure(null);
          setAttempt((n) => n + 1);
        }}
      />
    );
  }
  if (failure !== null) return <Banner tone="attention">{t(failure)}</Banner>;
  if (entry === null) {
    return (
      <p role="status" className="flex items-center gap-2 text-fg-muted">
        <Spinner />
        {t('loading')}
      </p>
    );
  }
  return <EntryDetails entry={entry} zone={zone} permissionKeys={permissionKeys} onShow={onShow} />;
}

function EntryDetails({
  entry,
  zone,
  permissionKeys,
  onShow,
}: Pick<EntryPanelProps, 'zone' | 'permissionKeys' | 'onShow'> & {
  readonly entry: ActivityEntry;
}) {
  const t = useTranslations('activity-log.entry');
  const locale = useLocale();
  const targetWords = useAuditTargetWords();
  const actorWords = useActorWords();
  const codeName = useCodeName();
  const { actor, target, seal } = entry;
  const who = actorWords(entry);
  const name = recordName(target);
  const type = targetWords(target.type);
  const href = recordHref(target, permissionKeys);
  const others = Math.max(0, entry.sameRequest - 1);
  const reason = entry.fields.some(
    ({ name: field, before, after }) =>
      REASON_FLAGS.has(field) && (after.value ?? before.value) === true,
  );
  const actorId = actor.id;

  const rows: DataListRow[] = [
    {
      label: t('who'),
      value: (
        <Facts
          first={<bdi>{who.name}</bdi>}
          second={entry.twoStep ? t('two-step', { note: who.note }) : who.note}
          action={
            actorId === null ? null : (
              <Button variant="link" size="sm" onClick={() => onShow({ actor: actorId })}>
                {t('by-person')}
              </Button>
            )
          }
        />
      ),
    },
    {
      label: t('when'),
      value: (
        <Facts
          first={withSeconds(entry.occurredAt, locale, zone)}
          second={zoneLabel(new Date(entry.occurredAt), locale, zone)}
        />
      ),
    },
    {
      label: t('on'),
      value: (
        <Facts
          first={name === null ? type : <bdi>{name}</bdi>}
          second={name === null ? null : type}
          action={
            <Button
              variant="link"
              size="sm"
              onClick={() => onShow({ targetType: target.type, target: target.id })}
            >
              {t('on-record')}
            </Button>
          }
        />
      ),
    },
    {
      label: t('record'),
      value:
        seal === null ? (
          <Facts first={<Badge tone="neutral">{t('waiting')}</Badge>} second={t('waiting-help')} />
        ) : (
          <Facts
            first={<Badge tone="success">{t('sealed')}</Badge>}
            second={t('number', { number: numberFormat(locale).format(seal.number) })}
          />
        ),
    },
    ...(reason
      ? [{ label: t('reason'), value: <Facts first={t('reason-kept')} /> } satisfies DataListRow]
      : []),
    {
      label: t('same-request'),
      value: (
        <Facts
          first={others > REQUEST_CAP - 1 ? t('others-many') : t('others', { count: others })}
          action={
            others === 0 ? null : (
              <Button variant="link" size="sm" onClick={() => onShow({ request: entry.request })}>
                {t('show')}
              </Button>
            )
          }
        />
      ),
    },
  ];
  return (
    <div className="flex flex-col gap-5">
      {href === null ? null : (
        <div>
          <LinkButton variant="secondary" href={href}>
            {t('open', { type: type.toLocaleLowerCase(locale) })}
          </LinkButton>
        </div>
      )}
      <DataList missing="–" rows={rows} />
      <Changes entry={entry} />
      <section className="flex flex-col gap-2 border-t border-line-row pt-4">
        <h3 className="text-sm font-semibold text-fg">{t('technical')}</h3>
        <DataList
          missing="–"
          rows={[
            { label: t('area'), value: entry.area === null ? null : codeName('area', entry.area) },
            { label: t('module'), value: codeName('module', entry.module) },
            { label: t('code'), value: <Code text={entry.action} /> },
            { label: t('record-id'), value: <Code text={entry.id} /> },
            { label: t('target-id'), value: <Code text={target.id} /> },
            { label: t('request-id'), value: <Code text={entry.request} /> },
          ]}
        />
      </section>
    </div>
  );
}

/** The day and the time to the second: two acts of one minute are told apart. */
function withSeconds(iso: string, locale: string, zone: string): string {
  return dateFormat(locale, { dateStyle: 'medium', timeStyle: 'medium', timeZone: zone }).format(
    new Date(iso),
  );
}

function Facts({
  first,
  second = null,
  action = null,
}: {
  readonly first: React.ReactNode;
  readonly second?: React.ReactNode;
  readonly action?: React.ReactNode;
}) {
  return (
    <span className="flex flex-col items-start gap-0.5">
      <span className="wrap-anywhere">{first}</span>
      {second === null ? null : <span className="text-sm text-fg-muted">{second}</span>}
      {action}
    </span>
  );
}

const Code = ({ text }: { readonly text: string }) => (
  <code dir="ltr" className="font-mono text-xs wrap-anywhere">
    {text}
  </code>
);

/** Each recorded field before and after: a table, and one block per field on a phone. */
function Changes({ entry }: { readonly entry: ActivityEntry }) {
  const t = useTranslations('activity-log.entry');
  const fieldWords = useAuditFieldWords();
  const textOf = useAuditValueText();
  const { fields, currency } = entry;
  const valuesOf = useCallback(
    (side: 'before' | 'after') =>
      Object.fromEntries(
        fields.flatMap((field) =>
          field[side].state === 'value' ? [[field.name, field[side].value]] : [],
        ),
      ),
    [fields],
  );
  if (fields.length === 0) return <p className="text-fg-muted">{t('no-fields')}</p>;
  const beside = {
    before: { ...valuesOf('after'), ...valuesOf('before') },
    after: { ...valuesOf('before'), ...valuesOf('after') },
  };
  const side = (field: EntryField, which: 'before' | 'after') => {
    const { state, value } = field[which];
    if (state === 'hidden') return <span className="text-fg-muted">{t('hidden')}</span>;
    if (state === 'withheld') return <span className="text-fg-muted">{t('withheld')}</span>;
    const text = textOf({
      field: field.name,
      kind: field.kind ?? '',
      ...(state === 'absent' ? {} : { value }),
      beside: beside[which],
      currency,
    });
    return <span className={state === 'absent' ? 'text-fg-muted' : ''}>{text}</span>;
  };
  const cell =
    'px-4 py-2.5 align-top wrap-anywhere max-sm:grid max-sm:grid-cols-[5rem_minmax(0,1fr)] max-sm:gap-2 max-sm:p-0 max-sm:before:text-fg-muted max-sm:before:content-[attr(data-label)]';
  return (
    <div className="overflow-x-auto rounded-lg border border-line">
      <table className="w-full table-fixed text-start text-sm max-sm:block">
        <caption className="sr-only">{t('changes')}</caption>
        <thead className="bg-muted text-fg-muted max-sm:sr-only">
          <tr>
            {(['field', 'before', 'after'] as const).map((id) => (
              <th key={id} scope="col" className="px-4 py-2.5 text-start font-medium">
                {t(id)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line-row max-sm:block">
          {fields.map((field) => (
            <tr key={field.name} className="max-sm:flex max-sm:flex-col max-sm:gap-1 max-sm:p-4">
              <th
                scope="row"
                className="px-4 py-2.5 text-start align-top font-medium wrap-anywhere max-sm:p-0"
              >
                {fieldWords(field.name)}
              </th>
              <td data-label={t('before')} className={cell}>
                {side(field, 'before')}
              </td>
              <td data-label={t('after')} className={cell}>
                {side(field, 'after')}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
