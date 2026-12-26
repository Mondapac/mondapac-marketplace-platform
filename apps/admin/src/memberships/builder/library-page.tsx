'use client';

import { Badge, CARD_TABLE, PageHeader } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { listText } from '../../shared/intl.ts';
import { planHref, type Library, type Piece, type PlanContent, type Program } from './types.ts';
import { usePieceText } from './use-piece-text.ts';

/** The keys of every piece one version or draft uses, conditions and benefits together. */
function keysOf(content: PlanContent | undefined): readonly string[] {
  if (content === undefined) return [];
  const trees = [content.audience, content.entryConditions, content.stayConditions];
  return [
    ...trees.flatMap((tree) =>
      tree.items.flatMap((item) =>
        'items' in item ? item.items.map((use) => use.key) : [item.key],
      ),
    ),
    ...content.benefits.map((use) => use.key),
  ];
}

/**
 * What a plan can be made of: every condition and benefit, the numbers each one takes, and the
 * plans that use it. A piece is added in code, so there is nothing to edit here.
 */
export function LibraryPage({
  library,
  programs,
}: {
  readonly library: Library;
  /** null when a program could not be read: where a piece is used is then not shown. */
  readonly programs: readonly Program[] | null;
}) {
  const locale = useLocale();
  const t = useTranslations('memberships.builder');
  const text = usePieceText(library);
  const usedIn = (key: string) =>
    (programs ?? []).flatMap((program) =>
      program.plans
        .filter((plan) =>
          [plan.draft?.content, plan.live?.content].some((content) =>
            keysOf(content).includes(key),
          ),
        )
        .map((plan) => ({ id: plan.id, name: plan.name, href: planHref(program.id, plan.id) })),
    );
  const table = (title: string, pieces: readonly Piece[]) => (
    <section aria-label={title} className="flex flex-col gap-3">
      <h2 className="m-0 text-base font-semibold text-fg">{title}</h2>
      <div className="overflow-x-auto rounded-lg border border-line bg-surface">
        <table className={CARD_TABLE.table}>
          <caption className="sr-only">{title}</caption>
          <thead className={CARD_TABLE.head}>
            <tr>
              {[
                t('col.name'),
                t('col.for'),
                t('col.settings'),
                ...(programs === null ? [] : [t('col.used')]),
                t('col.status'),
              ].map((label) => (
                <th key={label} scope="col" className="px-4 py-3 text-start font-medium">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className={CARD_TABLE.body}>
            {pieces.map((piece) => {
              const used = usedIn(piece.key);
              return (
                <tr key={piece.key} className={CARD_TABLE.row}>
                  <td className={`${CARD_TABLE.cell} font-medium text-fg`}>{piece.label}</td>
                  <td className={CARD_TABLE.labelled} data-label={t('col.for')}>
                    <span>
                      {listText(
                        piece.audiences.map((each) =>
                          t(`audience-name.${each === 'seller' ? 'seller' : 'buyer'}`),
                        ),
                        locale,
                      )}
                    </span>
                  </td>
                  <td className={CARD_TABLE.labelled} data-label={t('col.settings')}>
                    <ul className="m-0 flex list-none flex-col gap-1 p-0">
                      {piece.fields.map((field) => {
                        const bounds = text.boundsText(field);
                        return (
                          <li key={field.name}>
                            {bounds === null
                              ? field.label
                              : t('field-value', { label: field.label, value: bounds })}
                          </li>
                        );
                      })}
                    </ul>
                  </td>
                  {programs === null ? null : (
                    <td className={CARD_TABLE.labelled} data-label={t('col.used')}>
                      {used.length === 0 ? (
                        <span>{t('no-plan')}</span>
                      ) : (
                        <span className="flex flex-wrap gap-x-3 gap-y-1">
                          {used.map((plan) => (
                            <a key={plan.id} className="text-link underline" href={plan.href}>
                              <bdi>{plan.name}</bdi>
                            </a>
                          ))}
                        </span>
                      )}
                    </td>
                  )}
                  <td className={CARD_TABLE.corner}>
                    {piece.state === 'available' ? (
                      <Badge tone="success">{t('available')}</Badge>
                    ) : (
                      <Badge tone="neutral">{t('not-available')}</Badge>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={t('library')} />
      {table(t('conditions'), library.conditions)}
      {table(t('tab.benefits'), library.benefits)}
    </div>
  );
}
