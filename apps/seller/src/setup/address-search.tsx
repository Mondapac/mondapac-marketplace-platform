'use client';

import { FieldStatus, SuggestField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import {
  MIN_SEARCH,
  SEARCH_PAUSE_MS,
  foundLine,
  keepAddress,
  placeLine,
  searchAddresses,
  type FoundAddress,
  type LookupProblem,
} from './address-lookup.ts';

type Note =
  | { readonly kind: 'none' | 'filling' | 'not-filled' | 'not-picked' | LookupProblem }
  | { readonly kind: 'filled'; readonly address: string; readonly unit: string };

/**
 * Finds a street address while the seller types, and hands over the one that is picked. The search
 * is only help: `onPicked` gets null when the picked address could not be read, and the seller types it.
 */
export function AddressSearch({
  label,
  csrfToken,
  edits,
  held,
  onBusy,
  onUnpicked,
  onPicked,
}: {
  readonly label: string;
  readonly csrfToken: string;
  /** Rises when a field that a pick fills is typed in: a pick still on its way is dropped. */
  readonly edits: number;
  /** Rises when a save was held for a text nobody picked: the box says so and takes the focus. */
  readonly held: number;
  /** A picked address is on its way: a save has to wait for it. */
  readonly onBusy: (busy: boolean) => void;
  /** Whether the box holds a text that is not the address of the fields. */
  readonly onUnpicked: (unpicked: boolean) => void;
  /** Answers the unit that stays in the fields beside the picked address. */
  readonly onPicked: (found: FoundAddress | null) => string;
}) {
  const t = useTranslations();
  const [text, setText] = useState('');
  const [found, setFound] = useState<readonly FoundAddress[]>([]);
  const [searching, setSearching] = useState(false);
  const [note, setNote] = useState<Note | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** Rises with every search and pick: an answer to an older one is not used. */
  const round = useRef(0);
  /** The text the suggestions are about: coming back to the field does not search again. */
  const answered = useRef('');
  const picking = useRef(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(
    () => () => {
      clearTimeout(timer.current);
      round.current += 1;
    },
    [],
  );

  function busy(now: boolean) {
    picking.current = now;
    onBusy(now);
  }

  // Only an edit drops the pick.
  useEffect(() => {
    if (!picking.current) return;
    round.current += 1;
    busy(false);
    setNote(null);
  }, [edits]);

  useEffect(() => {
    if (held === 0) return;
    clearTimeout(timer.current);
    round.current += 1;
    // The focus must not search again: its list would cover the message.
    answered.current = text.trim();
    setSearching(false);
    setFound([]);
    setNote({ kind: 'not-picked' });
    box.current?.querySelector('input')?.focus();
    answered.current = '';
  }, [held]);

  function search(typed: string) {
    const query = typed.trim();
    if (query === answered.current) return;
    answered.current = query;
    clearTimeout(timer.current);
    const mine = (round.current += 1);
    busy(false);
    setNote(null);
    if (query.length < MIN_SEARCH) {
      setFound([]);
      setSearching(false);
      return;
    }
    setSearching(true);
    timer.current = setTimeout(() => {
      void searchAddresses(query, csrfToken).then((answer) => {
        if (mine !== round.current) return;
        setSearching(false);
        setFound(answer.ok ? answer.body : []);
        if (!answer.ok) {
          answered.current = '';
          setNote({ kind: answer.problem });
        } else if (answer.body.length === 0) setNote({ kind: 'none' });
      });
    }, SEARCH_PAUSE_MS);
  }

  function pick(line: string) {
    const picked = found.find((place) => foundLine(place) === line);
    if (picked === undefined) return;
    clearTimeout(timer.current);
    answered.current = line;
    const mine = (round.current += 1);
    setFound([]);
    setSearching(false);
    setNote({ kind: 'filling' });
    busy(true);
    onUnpicked(false);
    void keepAddress(picked, csrfToken).then((kept) => {
      if (mine !== round.current) return;
      busy(false);
      onUnpicked(kept === null);
      const unit = onPicked(kept);
      setNote(
        kept === null ? { kind: 'not-filled' } : { kind: 'filled', address: foundLine(kept), unit },
      );
    });
  }

  return (
    // Enter in the search box never sends the step.
    <div ref={box} onKeyDown={(event) => event.key === 'Enter' && event.preventDefault()}>
      <SuggestField
        label={label}
        value={text}
        onChange={(typed) => {
          setText(typed);
          onUnpicked(typed.trim() !== '');
        }}
        onSearch={search}
        onPick={(option) => pick(option.value)}
        options={found.map((place) => ({
          value: foundLine(place),
          label: place.street,
          description: placeLine(place),
        }))}
        loading={searching}
        loadingLabel={t('sellers.address.search.searching')}
        listLabel={t('sellers.address.search.list')}
        maxLength={120}
        help={t('sellers.address.search.help')}
        status={note === null ? undefined : <SearchNote note={note} />}
      />
    </div>
  );
}

function SearchNote({ note }: { readonly note: Note }) {
  const t = useTranslations();
  switch (note.kind) {
    case 'filled':
      return (
        <FieldStatus tone="success">
          {note.unit === ''
            ? t('sellers.address.search.filled', { address: note.address })
            : t('sellers.address.search.filled-unit', { address: note.address, unit: note.unit })}
        </FieldStatus>
      );
    case 'filling':
      return <FieldStatus tone="checking">{t('sellers.address.search.filling')}</FieldStatus>;
    case 'none':
      return <FieldStatus tone="info">{t('sellers.address.search.none')}</FieldStatus>;
    case 'not-filled':
      return <FieldStatus tone="attention">{t('sellers.address.search.not-filled')}</FieldStatus>;
    case 'not-picked':
      return <FieldStatus tone="attention">{t('sellers.address.search.not-picked')}</FieldStatus>;
    case 'throttled':
      return <FieldStatus tone="attention">{t('sellers.address.search.throttled')}</FieldStatus>;
    case 'failed':
      return <FieldStatus tone="attention">{t('sellers.address.search.failed')}</FieldStatus>;
  }
}
