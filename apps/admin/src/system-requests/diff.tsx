'use client';

import { Banner, Button, Card, DataList } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { isPayoutSetting, usePayoutWords } from '../commission-settings/payout-numbers.tsx';
import { formatInstant } from '../shared/format.ts';
import { listText, numberFormat } from '../shared/intl.ts';
import { formatMinor } from '../wallet/money.ts';
import { useRoleNames } from './role-names.ts';
import { useFieldWords, useValueWords } from '../shared/code-words.ts';

type Values = Readonly<Record<string, unknown>>;

const PAYOUT_TERMS = 'commission-payouts.payout-terms';
const SELLER_RATE = 'commission-payouts.commission-rate';

/** How the panel words one field of one kind; a field the registry lacks is shown by its value. */
type FieldKind = 'percent-bps' | 'text' | 'role-ref';

/** A field title the registry words instead of the field's own name (`field.<title>`). */
type FieldTitle = 'role' | 'setting' | 'value' | 'start' | 'rate';

/**
 * The per-kind renderer registry: which fields hold something that needs more than its raw value
 * (a rate in basis points), and what a null value means for the field. A kind that is not here
 * falls back to the generic key and value list, which is always safe: values are inert text.
 */
const REGISTRY: Readonly<
  Record<
    string,
    Readonly<
      Record<
        string,
        {
          readonly kind?: FieldKind;
          readonly empty?: 'market-default';
          readonly title?: FieldTitle;
        }
      >
    >
  >
> = {
  [SELLER_RATE]: {
    rateBps: { kind: 'percent-bps', empty: 'market-default', title: 'rate' },
    startsAt: { title: 'start' },
  },
  [PAYOUT_TERMS]: {
    setting: { title: 'setting' },
    value: { title: 'value' },
    startsAt: { title: 'start' },
  },
  'wallet.market-status': {},
  'memberships.plan-publish': {},
  'memberships.program-status': {},
  // Role ids, named by the role catalogue (role-names.ts); an id without a name stays the id.
  'identity.admin-roles': { roleIds: { kind: 'role-ref', title: 'role' } },
  'identity.admin-invitation': { roleId: { kind: 'role-ref', title: 'role' } },
  'identity.admin-invitation-sensitive': { roleId: { kind: 'role-ref', title: 'role' } },
};

/** The fields that hold a code of the API; every other text is shown as it was typed. */
const CODE_FIELDS: ReadonlySet<string> = new Set(['status', 'kind', 'unsupported', 'order']);

/** The names of the ids a `role-ref` field holds (role id -> role name); empty when unknown. */
const RoleNames = createContext<ReadonlyMap<string, string>>(new Map());

/** A field's title: the registry's wording, else the field's own name made readable. */
function useFieldTitle(kind: string): (field: string) => string {
  const t = useTranslations('system-requests.diff');
  const nameOf = useFieldWords();
  return (field) => {
    const title = REGISTRY[kind]?.[field]?.title;
    return title === undefined ? nameOf(field) : t(`field.${title}`);
  };
}

/** "maxRefund" -> "Max refund", "list-paging" -> "List paging". */
export function humanKey(key: string): string {
  const spaced = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim()
    .toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

const isRecord = (value: unknown): value is Values =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isMoney = (value: unknown): value is { amount: string | number; currency: string } =>
  isRecord(value) &&
  Object.keys(value).length === 2 &&
  (typeof value['amount'] === 'string' || typeof value['amount'] === 'number') &&
  typeof value['currency'] === 'string';

/** True when two JSON values are the same, key order aside. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((entry, index) => sameValue(entry, b[index]));
  }
  if (isRecord(a) && isRecord(b)) {
    const keys = Object.keys(a);
    return (
      keys.length === Object.keys(b).length &&
      keys.every((key) => key in b && sameValue(a[key], b[key]))
    );
  }
  return false;
}

/** The field names of a diff: the after's own order first, then names only the before had. */
export function diffKeys(before: Values, after: Values): readonly string[] {
  return [...Object.keys(after), ...Object.keys(before).filter((key) => !(key in after))];
}

function Value({
  kind,
  field,
  value,
  depth = 0,
}: {
  readonly kind: string;
  readonly field: string;
  readonly value: unknown;
  readonly depth?: number;
}): ReactNode {
  const t = useTranslations('system-requests.diff');
  const locale = useLocale();
  const rule = REGISTRY[kind]?.[field];
  const nameOf = useFieldWords();
  const wordOf = useValueWords();
  /** A code in the panel's words, where the field holds codes and never a typed text. */
  const said = (text: string) => (CODE_FIELDS.has(field) ? (wordOf(text) ?? text) : text);
  const roleNames = useContext(RoleNames);
  if (rule?.kind === 'role-ref' && depth === 0) {
    const name = (id: unknown) =>
      typeof id === 'string' ? (roleNames.get(id) ?? id) : JSON.stringify(id);
    if (typeof value === 'string') {
      return (
        <span className="break-words">
          <bdi>{name(value)}</bdi>
        </span>
      );
    }
    if (Array.isArray(value) && value.length > 0) {
      return <span className="break-words">{listText(value.map(name), locale)}</span>;
    }
  }
  if (value === null || value === undefined) {
    return (
      <span className="text-fg-muted">
        {rule?.empty === 'market-default' ? t('market-default') : t('not-set')}
      </span>
    );
  }
  if (typeof value === 'boolean') return <>{value ? t('on') : t('off')}</>;
  if (typeof value === 'number') {
    if (rule?.kind === 'percent-bps') {
      return (
        <>
          {numberFormat(locale, { style: 'percent', maximumFractionDigits: 2 }).format(
            value / 10_000,
          )}
        </>
      );
    }
    return <>{numberFormat(locale, {}).format(value)}</>;
  }
  if (typeof value === 'string') {
    return value === '' ? (
      <span className="text-fg-muted">{t('empty')}</span>
    ) : (
      <span className="whitespace-pre-wrap break-words">
        <bdi>{said(value)}</bdi>
      </span>
    );
  }
  if (isMoney(value)) {
    const minor = String(value.amount);
    return (
      <>
        {/^[0-9]{1,18}$/.test(minor)
          ? formatMinor(minor, value.currency, locale)
          : `${minor} ${value.currency}`}
      </>
    );
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return <span className="text-fg-muted">{t('empty')}</span>;
    if (depth >= 2 || value.some((entry) => typeof entry === 'object' && entry !== null)) {
      return <code className="break-all text-xs">{JSON.stringify(value)}</code>;
    }
    return (
      <span className="break-words">
        {listText(
          value.map((entry) => said(String(entry))),
          locale,
        )}
      </span>
    );
  }
  if (isRecord(value)) {
    if (depth >= 2) return <code className="break-all text-xs">{JSON.stringify(value)}</code>;
    return (
      <dl className="flex flex-col gap-1">
        {Object.entries(value).map(([key, inner]) => (
          <div key={key} className="flex flex-wrap gap-x-2">
            <dt className="text-fg-muted">{nameOf(key)}:</dt>
            <dd>
              <Value kind={kind} field={key} value={inner} depth={depth + 1} />
            </dd>
          </div>
        ))}
      </dl>
    );
  }
  return <code className="break-all text-xs">{JSON.stringify(value)}</code>;
}

/** One payout term or the commission rate of a seller in words; any other request, and an older one, as it is. */
function useWorded(kind: string, currency: string): (values: Values) => Values {
  const t = useTranslations('commission-settings.setting');
  const terms = useTranslations('payouts.seller.terms');
  const locale = useLocale();
  const words = usePayoutWords(currency);
  return (values) => {
    const { setting, number, startsAt } = values;
    const start = typeof startsAt === 'string' ? { startsAt: formatInstant(startsAt, locale) } : {};
    if (kind === SELLER_RATE) {
      const hidden = ['id', 'startsAt', 'keptValue'];
      const rest = Object.entries(values).filter(([key]) => !hidden.includes(key));
      return { ...Object.fromEntries(rest), ...start };
    }
    if (kind !== PAYOUT_TERMS || typeof setting !== 'string' || !isPayoutSetting(setting)) {
      return values;
    }
    if (number !== null && (typeof number !== 'number' || values['currency'] !== currency)) {
      return values;
    }
    return {
      setting: t(`${setting}.name`),
      value: number === null ? terms('general') : words(setting, number),
      ...start,
    };
  };
}

/**
 * The "What changed" card: Before (the value a reject restores) and After (live now) side by
 * side, aligned by field; a changed field has a marker and the words "changed" for screen
 * readers; unchanged fields sit behind a disclosure. Shown only when the API sent both sides;
 * otherwise a note says who may see them. A decided or superseded request keeps the card as
 * history. On a phone the columns stack, After first.
 */
export function ChangeDiff({
  kind,
  history,
  ...stored
}: {
  readonly kind: string;
  readonly before: Values | null;
  readonly after: Values | null;
  /** The request is decided or superseded: the card is a record of the change. */
  readonly history: boolean;
}) {
  const t = useTranslations('system-requests.diff');
  const [showSame, setShowSame] = useState(false);
  const roleNames = useRoleNames(kind);
  const title = useFieldTitle(kind);
  const currency = stored.after?.['currency'];
  const worded = useWorded(kind, typeof currency === 'string' ? currency : '');
  const before = stored.before === null ? null : worded(stored.before);
  const after = stored.after === null ? null : worded(stored.after);
  if (before === null || after === null) {
    return (
      <Card title={t('title')}>
        <Banner tone="info">{t('hidden')}</Banner>
      </Card>
    );
  }
  const keys = diffKeys(before, after);
  const changed = keys.filter((key) => !sameValue(before[key], after[key]));
  // A payout term's numbers say nothing without the term they are of.
  const always = (key: string) => kind === PAYOUT_TERMS && key === 'setting';
  const same = keys.filter((key) => sameValue(before[key], after[key]) && !always(key));
  const row = (key: string, isChanged: boolean) => (
    <li
      key={key}
      className={`flex flex-col gap-1 border-s-4 px-4 py-3 ${isChanged ? 'border-attention-border' : 'border-transparent'}`}
    >
      <p className="text-sm font-medium text-fg">
        {title(key)}
        {isChanged ? <span className="sr-only"> ({t('changed')})</span> : null}
      </p>
      <div className="grid gap-3 text-sm sm:grid-cols-2">
        {/* DOM order is Before, then After; a phone shows After first. */}
        <div className="flex flex-col gap-0.5 max-sm:order-2">
          <span className="text-xs text-fg-muted">{t('before')}</span>
          <div className="min-w-0">
            <Value kind={kind} field={key} value={before[key]} />
          </div>
        </div>
        <div className="flex flex-col gap-0.5 max-sm:order-1">
          <span className="text-xs text-fg-muted">{t('after')}</span>
          <div className="min-w-0">
            <Value kind={kind} field={key} value={after[key]} />
          </div>
        </div>
      </div>
    </li>
  );
  return (
    <RoleNames.Provider value={roleNames}>
      <Card title={history ? t('title-history') : t('title')} flush>
        <div className="hidden gap-3 border-b border-line-row bg-muted px-4 py-2 text-xs font-medium text-fg-muted sm:grid sm:grid-cols-2">
          <span>
            {t('before')} <span className="font-normal">({t('before-help')})</span>
          </span>
          <span>
            {t('after')} <span className="font-normal">({t('after-help')})</span>
          </span>
        </div>
        <ul className="divide-y divide-line-row">
          {keys.filter(always).map((key) => row(key, changed.includes(key)))}
          {changed.filter((key) => !always(key)).map((key) => row(key, true))}
          {changed.length === 0 ? (
            <li className="px-4 py-3 text-sm text-fg-muted">{t('no-changes')}</li>
          ) : null}
        </ul>
        {same.length > 0 ? (
          <div className="border-t border-line-row px-4 py-2">
            <Button
              variant="link"
              className="max-sm:min-h-11"
              aria-expanded={showSame}
              onClick={() => setShowSame((current) => !current)}
            >
              {showSame ? t('hide-unchanged') : t('show-unchanged', { count: same.length })}
            </Button>
            {showSame ? (
              <ul className="mt-1 divide-y divide-line-row">
                {same.map((key) => row(key, false))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </Card>
    </RoleNames.Provider>
  );
}

/** The action names the panel words; any other is shown by its own name. */
const ACTIONS = [
  'delete',
  'merge',
  'import',
  'create',
  'discard',
  'archive',
  'merge-values',
  'move-products',
  'invite',
  'grant',
  'correct',
] as const;

/**
 * The "Requested action" card of a request that waits for approval: the action (from
 * `after.action`) with its details, and what the subject holds now (`before`) as the values the
 * action would apply to. There is no Current/Proposed diff: nothing has been changed. Without
 * `after` a note says who may see the details; without `before` the second card is left out.
 */
export function RequestedAction({
  kind,
  before,
  after,
  history,
}: {
  readonly kind: string;
  readonly before: Values | null;
  readonly after: Values | null;
  /** The request is decided: the card is a record of what was asked. */
  readonly history: boolean;
}) {
  const t = useTranslations('system-requests.requested');
  const roleNames = useRoleNames(kind);
  const title = useFieldTitle(kind);
  if (after === null) {
    return (
      <Card title={t('title')}>
        <Banner tone="info">{t('hidden')}</Banner>
      </Card>
    );
  }
  const action = typeof after['action'] === 'string' ? after['action'] : null;
  const into =
    typeof after['intoName'] === 'string' && after['intoName'] !== '' ? after['intoName'] : null;
  const name =
    action === 'merge' && into !== null
      ? t('merge-into', { name: into })
      : action === null
        ? t('unknown-action')
        : (ACTIONS as readonly string[]).includes(action)
          ? t(`action.${action}`)
          : humanKey(action);
  const details = Object.entries(after).filter(
    ([key]) => key !== 'action' && !(key === 'intoName' && into !== null),
  );
  return (
    <RoleNames.Provider value={roleNames}>
      <Card title={history ? t('title-history') : t('title')}>
        <p className="text-base font-medium text-fg">
          <bdi>{name}</bdi>
        </p>
        {details.length > 0 ? (
          <DataList
            missing={t('none')}
            rows={details.map(([key, value]) => ({
              label: title(key),
              value: <Value kind={kind} field={key} value={value} />,
            }))}
          />
        ) : null}
      </Card>
      {before === null ? null : (
        <Card title={t('current-title')}>
          {Object.keys(before).length === 0 ? (
            <p className="text-sm text-fg-muted">{t('none')}</p>
          ) : (
            <DataList
              missing={t('none')}
              rows={Object.entries(before).map(([key, value]) => ({
                label: title(key),
                value: <Value kind={kind} field={key} value={value} />,
              }))}
            />
          )}
        </Card>
      )}
    </RoleNames.Provider>
  );
}
