'use client';

import { Banner } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useLayoutEffect, useRef } from 'react';
import type { TypeProblem } from './errors.ts';
import { titleOf } from './conditions.ts';
import type { TypeContent } from './types.ts';
import { languageName, listText } from '../../shared/intl.ts';

/** Why a save of a type was refused, each with the requirement, check and language it is about. */
function TypeIssueList({
  problem,
  sent,
}: {
  readonly problem: TypeProblem | null;
  /** The content that was refused: the API names a requirement and a check by position. */
  readonly sent: TypeContent;
}) {
  const t = useTranslations('certificates.types.revise');
  const locale = useLocale();
  if (problem === null) return null;
  const lines = [
    ...problem.issues.map((key) => t(`issue.${key}` as never)),
    ...(problem.placed ?? []).map((issue) => {
      const requirement =
        issue.requirement === undefined ? undefined : sent.requirements?.[issue.requirement];
      const where = [
        requirement === undefined ? null : titleOf(requirement, locale),
        issue.check === undefined ? null : t('issue-check', { n: issue.check + 1 }),
        issue.locale === undefined ? null : languageName(issue.locale, locale),
      ].filter((part) => part !== null);
      const text = t(`issue.${issue.key}` as never);
      return where.length === 0
        ? text
        : t('issue-at', { where: listText(where, locale), issue: text });
    }),
  ];
  if (lines.length === 0) return null;
  return (
    <ul className="list-disc ps-5 text-sm">
      {[...new Set(lines)].map((line) => (
        <li key={line} className="wrap-anywhere">
          {line}
        </li>
      ))}
    </ul>
  );
}

/**
 * A refused save, at the end of a confirm dialog, beside the button that was pressed. The list of
 * changes above it can be longer than the screen, so it is also brought into view.
 */
export function SaveProblem({
  problem,
  sent,
}: {
  readonly problem: TypeProblem | null;
  readonly sent: TypeContent;
}) {
  const t = useTranslations();
  const box = useRef<HTMLDivElement>(null);
  // Before paint: the message is never drawn out of view first.
  useLayoutEffect(() => {
    // The dialog itself scrolls and its buttons stick to its bottom, over its text: only its very
    // end is sure to be clear of them (scrollIntoView does not know about the buttons).
    const dialog = box.current?.closest('dialog');
    if (problem !== null && dialog) dialog.scrollTop = dialog.scrollHeight;
  }, [problem]);
  return (
    <div ref={box} aria-live="polite" className="flex flex-col gap-2">
      {problem === null ? null : <Banner tone="critical">{t(problem.key as never)}</Banner>}
      <TypeIssueList problem={problem} sent={sent} />
    </div>
  );
}
