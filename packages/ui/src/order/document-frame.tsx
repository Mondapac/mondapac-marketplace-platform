'use client';

import { useEffect, useId, type ReactNode } from 'react';

/** Prints in the light theme: a browser leaves backgrounds out, and the dark theme's text is near white. */
function useLightPrint() {
  useEffect(() => {
    const root = document.documentElement;
    let wasDark = false;
    const before = () => {
      if (root.dataset['theme'] !== 'dark') return;
      wasDark = true;
      root.dataset['theme'] = 'light';
    };
    const after = () => {
      if (wasDark) root.dataset['theme'] = 'dark';
      wasDark = false;
    };
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
      after();
    };
  }, []);
}

/** The frame of a numbered document that is laid out to print: its title, its number and its facts. */
export function DocumentFrame({
  title,
  number,
  facts,
  heading: Heading,
  children,
}: {
  readonly title: string;
  readonly number: readonly [label: string, value: string];
  /** What stands under the number, in this order. */
  readonly facts: readonly (readonly [label: string, value: ReactNode])[];
  /** One document is the page (h1), several are sections of it (h2). */
  readonly heading: 'h1' | 'h2';
  readonly children: ReactNode;
}) {
  const id = useId();
  useLightPrint();
  return (
    <article
      aria-labelledby={`${id} ${id}-number`}
      className="flex flex-col gap-4 rounded-lg border border-line bg-surface p-4 print:border-0 print:p-0"
    >
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
        <Heading id={id} className="text-xl font-semibold">
          {title}
        </Heading>
        <dl className="grid grid-cols-[auto_auto] gap-x-3 gap-y-1 text-sm">
          <dt className="text-fg-muted">{number[0]}</dt>
          <dd className="font-medium tabular-nums">
            <bdi id={`${id}-number`} className="whitespace-nowrap">
              {number[1]}
            </bdi>
          </dd>
          {facts.map(([label, value]) => (
            <Fact key={label} label={label} value={value} />
          ))}
        </dl>
      </header>
      {children}
    </article>
  );
}

const Fact = ({ label, value }: { readonly label: string; readonly value: ReactNode }) => (
  <>
    <dt className="text-fg-muted">{label}</dt>
    <dd>{value}</dd>
  </>
);
