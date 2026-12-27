'use client';

import { Button, Card, CARD_TABLE, EmptyState, IconButton, Switch, useConfirm } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useLayoutEffect, useRef, useState } from 'react';
import {
  leastPoints,
  MAX_REWARDS,
  nextKey,
  type Problems,
  type RewardItem,
} from './program-form.ts';
import { RewardDialog } from './reward-dialog.tsx';
import type { PointsProgram, Reward } from './types.ts';
import { useProblemText } from './use-problem-text.ts';
import type { ProgramWords } from './words.tsx';

/** What buyers can turn points into: its price, its limits and whether it is on. */
export function RewardList({
  items,
  program,
  problems,
  words,
  onChange,
}: {
  readonly items: readonly RewardItem[];
  readonly program: PointsProgram;
  /** What the API found, by path. */
  readonly problems: Problems;
  readonly words: ProgramWords;
  readonly onChange: (items: readonly RewardItem[]) => void;
}) {
  const t = useTranslations('points-program.rewards');
  const textOf = useProblemText(program);
  const confirm = useConfirm();
  const adder = useRef<HTMLButtonElement>(null);
  /** The list grew or shrank: its button takes the focus, also when it moved to or from the empty state. */
  const [changed, setChanged] = useState(false);
  useLayoutEffect(() => {
    if (!changed) return;
    adder.current?.focus();
    setChanged(false);
  }, [changed]);
  /** Taking it off is a loss only when buyers have it now. */
  const isOffered = ({ id }: Reward) =>
    id !== null && program.current?.rewards.some((one) => one.id === id && one.on) === true;
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const edited = items.findIndex(({ key }) => key === editing);
  const put = (item: RewardItem, reward: Reward) =>
    onChange(items.map((one) => (one === item ? { ...one, reward } : one)));
  const problemsAt = (index: number) =>
    Object.fromEntries(
      Object.entries(problems)
        .filter(([path]) => path.startsWith(`rewards.${index}.`))
        .map(([path, code]) => [path.slice(`rewards.${index}.`.length), code]),
    );
  const add = (
    <Button ref={adder} disabled={items.length >= MAX_REWARDS} onClick={() => setEditing('new')}>
      {t('add')}
    </Button>
  );

  return (
    <Card title={t('title')}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-fg-muted">{t('help')}</p>
        {items.length === 0 ? null : add}
      </div>
      {items.length === 0 ? (
        <EmptyState
          size="compact"
          icon="star"
          title={t('empty')}
          body={t('empty-body')}
          action={add}
        />
      ) : (
        <div className="overflow-x-auto max-lg:-mx-1 max-lg:px-1">
          <table className={CARD_TABLE.table}>
            <caption className="sr-only">{t('title')}</caption>
            <thead className={CARD_TABLE.head}>
              <tr>
                <th scope="col" className="px-4 py-3 text-start font-medium">
                  {t('reward')}
                </th>
                <th scope="col" className="px-4 py-3 text-start font-medium">
                  {t('points')}
                </th>
                <th scope="col" className="px-4 py-3 text-start font-medium">
                  {t('limits')}
                </th>
                <th scope="col" className="px-4 py-3 text-start font-medium">
                  {t('on')}
                </th>
                <th scope="col" className="px-4 py-3">
                  <span className="sr-only">{t('actions')}</span>
                </th>
              </tr>
            </thead>
            <tbody className={CARD_TABLE.body}>
              {items.map((item, index) => {
                const { reward } = item;
                const name = words.reward(reward);
                const [wrong] = Object.entries(problemsAt(index));
                return (
                  <tr key={item.key} className={CARD_TABLE.row}>
                    <th scope="row" className={`${CARD_TABLE.cell} text-start font-medium`}>
                      {name}
                      {wrong === undefined ? null : (
                        <span
                          id={`reward-problem-${item.key}`}
                          className="block font-normal text-critical-fg"
                        >
                          {textOf(
                            ...wrong,
                            words.count(
                              leastPoints(reward.kind, reward.months ?? 1, program.limits),
                            ),
                          )}
                        </span>
                      )}
                    </th>
                    <td data-label={t('points')} className={CARD_TABLE.labelled}>
                      <span className="tabular-nums">{words.count(reward.points)}</span>
                    </td>
                    <td data-label={t('limits')} className={CARD_TABLE.labelled}>
                      <span className="text-fg-muted">{words.terms(reward)}</span>
                    </td>
                    <td data-label={t('on')} className={CARD_TABLE.labelled}>
                      <Switch
                        checked={reward.on}
                        aria-label={t('switch', { reward: name })}
                        onCheckedChange={(on) => put(item, { ...reward, on })}
                      />
                    </td>
                    <td className={CARD_TABLE.corner}>
                      <span className="inline-flex gap-1">
                        <IconButton
                          icon="pencil"
                          {...(wrong === undefined
                            ? {}
                            : {
                                'data-wrong': true,
                                'aria-describedby': `reward-problem-${item.key}`,
                              })}
                          label={t('edit', { reward: name })}
                          onClick={() => setEditing(item.key)}
                        />
                        <IconButton
                          icon="trash"
                          label={t('remove', { reward: name })}
                          onClick={() =>
                            confirm.ask({
                              title: t('remove-title', { reward: name }),
                              body: t(
                                !isOffered(reward)
                                  ? 'remove-draft'
                                  : program.limits.lossNoticeOn
                                    ? 'remove-body'
                                    : 'remove-refused',
                                { days: program.noticeDays },
                              ),
                              confirmLabel: t('remove-yes'),
                              cancelLabel: t('remove-no'),
                              onConfirm: () => {
                                onChange(items.filter((one) => one !== item));
                                setChanged(true);
                              },
                            })
                          }
                        />
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {problems.rewards === undefined ? null : (
        <p role="alert" className="text-sm text-critical-fg">
          {textOf('rewards', problems.rewards)}
        </p>
      )}
      {editing === null ? null : (
        <RewardDialog
          key={editing}
          reward={items[edited]?.reward ?? null}
          found={edited < 0 ? {} : problemsAt(edited)}
          program={program}
          words={words}
          onClose={() => setEditing(null)}
          onDone={(reward) => {
            const item = items[edited];
            if (item === undefined) {
              onChange([...items, { key: nextKey(items), reward }]);
              setChanged(true);
            } else put(item, reward);
            setEditing(null);
          }}
        />
      )}
      {confirm.dialog}
    </Card>
  );
}
