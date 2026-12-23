'use client';

import { Icon } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import {
  FORM_SECTIONS,
  headingId,
  type EditorSection,
  type FormSection,
  type SectionState,
} from './popup-sections.ts';

/** A section counts as reached once its heading is this close under the top bar and the chips. */
const REACHED_PX = 180;

const isFormSection = (section: EditorSection): section is FormSection =>
  (FORM_SECTIONS as readonly string[]).includes(section);

/** The section in view: the last one whose heading was reached, or the last at the page's end. */
function useSectionInView(sections: readonly EditorSection[]) {
  const [current, setCurrent] = useState<EditorSection>(sections[0] ?? 'content');
  // A section chosen in the list stays the current one until the person scrolls by hand: a short
  // last section can never reach the top of the page.
  const chosen = useRef(false);
  const key = sections.join(' ');

  useEffect(() => {
    const ids = key.split(' ') as EditorSection[];
    const measure = () => {
      if (chosen.current) return;
      const root = document.documentElement;
      const atEnd =
        root.scrollHeight > window.innerHeight + 1 &&
        window.scrollY + window.innerHeight >= root.scrollHeight - 2;
      const reached = ids.filter((id) => {
        const heading = document.getElementById(headingId(id));
        return heading !== null && (atEnd || heading.getBoundingClientRect().top <= REACHED_PX);
      });
      setCurrent(reached.at(-1) ?? ids[0] ?? 'content');
    };
    const release = () => {
      chosen.current = false;
    };
    window.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('wheel', release, { passive: true });
    window.addEventListener('touchmove', release, { passive: true });
    window.addEventListener('pointerdown', release);
    window.addEventListener('keydown', release);
    return () => {
      window.removeEventListener('scroll', measure);
      window.removeEventListener('wheel', release);
      window.removeEventListener('touchmove', release);
      window.removeEventListener('pointerdown', release);
      window.removeEventListener('keydown', release);
    };
  }, [key]);

  const choose = (section: EditorSection) => {
    chosen.current = true;
    setCurrent(section);
    const heading = document.getElementById(headingId(section));
    heading?.focus({ preventScroll: true });
    heading?.closest('section')?.scrollIntoView({ block: 'start' });
  };
  return { current, choose };
}

/**
 * The parts of the editor beside the form: a list on a wide screen, a row of chips under the top bar
 * on a narrow one. A part shows a tick once it is complete and a red dot with the number of its
 * errors; choosing it moves there and puts the focus on its heading.
 */
export function PopupSectionNav({
  sections,
  states,
}: {
  readonly sections: readonly EditorSection[];
  readonly states: Readonly<Record<FormSection, SectionState>>;
}) {
  const t = useTranslations('content.popups.editor');
  const { current, choose } = useSectionInView(sections);
  const list = useRef<HTMLUListElement>(null);

  // Keeps the current chip in sight without moving the page.
  useEffect(() => {
    const row = list.current;
    const chip = row?.querySelector<HTMLElement>('[aria-current]');
    if (row === null || chip === null || chip === undefined) return;
    if (row.scrollWidth <= row.clientWidth) return;
    row.scrollLeft = chip.offsetLeft - (row.clientWidth - chip.offsetWidth) / 2;
  }, [current]);

  return (
    <nav
      aria-label={t('sections')}
      className="sticky top-(--mp-size-topbar-phone) z-10 -mx-1 min-w-0 bg-page py-2 md:top-(--mp-size-topbar) lg:top-[calc(var(--mp-size-topbar)+1rem)] lg:mx-0 lg:py-0"
    >
      <ul
        ref={list}
        className="relative m-0 flex list-none gap-2 overflow-x-auto px-1 py-1 lg:flex-col lg:gap-1 lg:overflow-visible lg:p-0"
      >
        {sections.map((section) => {
          const state = isFormSection(section) ? states[section] : null;
          const on = section === current;
          return (
            <li
              key={section}
              className={`shrink-0 ${section === 'performance' ? 'lg:mt-2 lg:border-t lg:border-line lg:pt-3' : ''}`}
            >
              <button
                type="button"
                aria-current={on ? 'true' : undefined}
                onClick={() => choose(section)}
                className={`flex min-h-11 w-full items-center gap-2 rounded-full border px-4 text-start text-sm font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-focus lg:min-h-10 lg:rounded-md lg:border-transparent lg:px-3 lg:whitespace-normal ${
                  on
                    ? 'border-accent bg-selected text-fg'
                    : 'border-line-control bg-surface text-fg-secondary hover:bg-muted lg:bg-transparent lg:hover:bg-muted'
                }`}
              >
                <span className="min-w-0 lg:flex-1">{t(`section.${section}`)}</span>
                {state === null || state.kind === 'open' ? null : state.kind === 'complete' ? (
                  <span className="shrink-0 text-success-fg">
                    <Icon name="check" className="size-4" />
                    <span className="sr-only">{t('section-complete')}</span>
                  </span>
                ) : (
                  <span className="flex shrink-0 items-center gap-1 text-critical-fg">
                    <span aria-hidden="true" className="size-2 rounded-full bg-critical-solid" />
                    <span aria-hidden="true">{state.count}</span>
                    <span className="sr-only">{t('section-errors', { count: state.count })}</span>
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
