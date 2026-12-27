import { Banner, CheckboxRow } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useId, useRef, useState } from 'react';
import { connectionService } from './services.ts';
import type { Connection } from './types.ts';

// The field that ties what the platform keeps to one account at the provider (`pinnedField` of a
// service): another value there cuts that data off, so it is warned about and confirmed on its own.

type Values = Readonly<Record<string, string>>;
/** `unknown`: there was an account before, but nothing of it is left to compare with. */
type PinnedChange = 'replaced' | 'restored' | 'unknown';

const sameEnd = (a: string, b: string) =>
  a.length === b.length ? a === b : a.length > b.length ? a.endsWith(b) : b.endsWith(a);

/**
 * Whether another account takes the place of the one in use, and how. `entered`: what was typed;
 * without it, the set that a restore brings back.
 */
export function pinnedChangeOf(
  connection: Connection,
  entered?: Values,
): { readonly kind: PinnedChange; readonly next: string } | null {
  const code = connectionService(connection.service)?.pinnedField;
  if (code === undefined || (connection.version === 0 && connection.source !== 'server')) {
    return null;
  }
  const before = connection.restorableHints?.[code] ?? null;
  const now = connection.fields.find((field) => field.code === code)?.value ?? null;
  const next = entered === undefined ? before : (entered[code] ?? '').trim();
  if (next === null || next === '') return null;
  // Of a removed set only the last characters are known; of an erased one nothing.
  const known = now ?? before;
  if (known !== null && sameEnd(known, next)) return null;
  return {
    kind: known === null ? 'unknown' : entered === undefined ? 'restored' : 'replaced',
    next,
  };
}

/** The warning and its own confirmation. `allows` says whether to go on, and asks when it was not ticked. */
export function usePinnedField(connection: Connection, entered?: Values) {
  const change = pinnedChangeOf(connection, entered);
  // The confirmed value, so another one asks again.
  const [confirmed, setConfirmed] = useState<string | null>(null);
  const [askedFor, setAskedFor] = useState<string | null>(null);
  const element = useRef<HTMLDivElement>(null);
  const ticked = change !== null && confirmed === change.next;
  return {
    change,
    ticked,
    missing: change !== null && !ticked && askedFor === change.next,
    element,
    tick: (on: boolean) => {
      setConfirmed(on && change !== null ? change.next : null);
      setAskedFor(null);
    },
    clear: () => {
      setConfirmed(null);
      setAskedFor(null);
    },
    allows: () => {
      if (change === null || ticked) return true;
      setAskedFor(change.next);
      element.current?.querySelector('input')?.focus();
      return false;
    },
  };
}

export function PinnedFieldWarning({
  connection,
  pinned,
  disabled,
}: {
  readonly connection: Connection;
  readonly pinned: ReturnType<typeof usePinnedField>;
  readonly disabled: boolean;
}) {
  const t = useTranslations('connections');
  const id = useId();
  const { change, missing } = pinned;
  if (change === null) return null;
  const words = `service.${connection.service}.pinned.${change.kind}`;
  return (
    <div ref={pinned.element}>
      <Banner tone="attention">
        <div className="flex flex-col gap-3">
          <p id={`${id}-warning`}>{t(`${words}.warning`)}</p>
          <CheckboxRow
            label={t(`${words}.confirm`)}
            describedBy={missing ? `${id}-warning ${id}-error` : `${id}-warning`}
            aria-invalid={missing}
            checked={pinned.ticked}
            disabled={disabled}
            onChange={(event) => pinned.tick(event.target.checked)}
          />
          {missing ? (
            <p id={`${id}-error`} role="alert" className="font-medium text-critical-fg">
              {t('tick-to-go-on')}
            </p>
          ) : null}
        </div>
      </Banner>
    </div>
  );
}
