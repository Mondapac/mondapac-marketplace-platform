'use client';

import { useLocale, useTranslations } from 'next-intl';
import type { TypeProblem } from './errors.ts';
import { titleOf } from './conditions.ts';
import type { TypeContent } from './types.ts';

/** Why a save of a type was refused, each with the requirement, check and language it is about. */
export function TypeIssueList({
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
        issue.locale ?? null,
      ].filter((part) => part !== null);
      const text = t(`issue.${issue.key}` as never);
      return where.length === 0 ? text : t('issue-at', { where: where.join(', '), issue: text });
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
