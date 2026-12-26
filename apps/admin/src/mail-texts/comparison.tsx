'use client';

import { Banner, Button } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import { SlotText } from './slot-text.tsx';
import { differences, type EditedText, type EmailPart } from './text-types.ts';

/** Two versions of the words side by side: only the parts that differ, each in full. */
export function Comparison({
  parts,
  first,
  second,
  titles,
}: {
  readonly parts: readonly EmailPart[];
  readonly first: EditedText;
  readonly second: EditedText;
  readonly titles: readonly [string, string];
}) {
  const t = useTranslations('emails.editor');
  const lines = differences(parts, first, second);
  if (lines.length === 0) return <p className="m-0">{t('compare.same')}</p>;
  const placeOf = (id: string | undefined) => {
    const name = parts.find((part) => part.id === id)?.name;
    return name === undefined ? null : (
      <span className="block text-sm text-fg-muted">{t('after', { part: name })}</span>
    );
  };
  const shown = (words: string | null) =>
    words === null ? (
      <span className="text-fg-muted">{t('compare.absent')}</span>
    ) : (
      <SlotText text={words} />
    );
  return (
    <ul className="m-0 flex list-none flex-col gap-3 p-0 text-fg">
      {lines.map((line) => (
        <li key={line.id} className="rounded-md border border-line bg-surface p-3">
          <p className="m-0 mb-2 text-sm font-semibold">
            <bdi>{line.name ?? t('added', { number: Number(line.id.slice(-1)) })}</bdi>
          </p>
          <dl className="m-0 grid gap-3 sm:grid-cols-2">
            {titles.map((title, at) => (
              <div key={title} className="min-w-0">
                <dt className="text-sm text-fg-muted">{title}</dt>
                <dd className="m-0">
                  {shown(at === 0 ? line.first : line.second)}
                  {placeOf(line.places?.[at])}
                </dd>
              </div>
            ))}
          </dl>
        </li>
      ))}
    </ul>
  );
}

/** A banner with buttons under its words, and the comparison one of them opens. */
export function CompareBanner({
  title,
  body,
  comparison,
  children,
}: {
  readonly title: string;
  readonly body: string;
  readonly comparison: ReactNode;
  readonly children?: ReactNode;
}) {
  const t = useTranslations('emails.editor.compare');
  const [isOpen, setOpen] = useState(false);
  return (
    <Banner tone="attention" title={title}>
      <div className="flex min-w-0 flex-col gap-3">
        <p className="m-0">{body}</p>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            size="sm"
            aria-expanded={isOpen}
            onClick={() => setOpen((value) => !value)}
          >
            {t(isOpen ? 'hide' : 'show')}
          </Button>
          {children}
        </div>
        {isOpen ? comparison : null}
      </div>
    </Banner>
  );
}
