'use client';

import { SegmentedControl, IconButton } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useConfirmRemove } from '../../shared/confirm-remove.tsx';
import {
  isGroup,
  newGroup,
  newPiece,
  type GroupForm,
  type PieceForm,
  type TreeForm,
} from './draft-form.ts';
import { AddPieceMenu, PieceCard } from './piece-card.tsx';
import type { PartProps } from './piece-fields.tsx';
import type { Piece } from './types.ts';

/**
 * Conditions joined by "all of these" or "any of these", with groups one level deep and never a
 * formula. The choice shows from the second line on: with one condition it says nothing.
 */
export function ConditionTreeEditor({
  label,
  tree,
  path,
  pieces,
  max,
  onChange,
  ...part
}: PartProps & {
  /** Names the tree for the controls that repeat on the page. */
  readonly label: string;
  readonly tree: TreeForm;
  readonly path: string;
  readonly pieces: readonly Piece[];
  /** The most conditions of one tree, groups included. */
  readonly max: number;
  readonly onChange: (tree: TreeForm) => void;
}) {
  const t = useTranslations('memberships.builder');
  const removal = useConfirmRemove();
  const pieceOf = (key: string) => pieces.find((piece) => piece.key === key);
  const total = tree.items.reduce((sum, item) => sum + (isGroup(item) ? item.items.length : 1), 0);
  const full = total >= max;
  const items = (next: TreeForm['items']) => onChange({ ...tree, items: next });
  const replace = (index: number, next: PieceForm | GroupForm) =>
    items(tree.items.map((item, at) => (at === index ? next : item)));
  const drop = (index: number) => items(tree.items.filter((_, at) => at !== index));

  const mode = (value: 'all' | 'any', name: string, set: (mode: 'all' | 'any') => void) => (
    <SegmentedControl
      label={name}
      value={value}
      disabled={part.disabled}
      options={[
        { value: 'all', label: t('match.all') },
        { value: 'any', label: t('match.any') },
      ]}
      onChange={(next) => set(next === 'any' ? 'any' : 'all')}
    />
  );

  return (
    <div className="flex min-w-0 flex-col items-stretch gap-3">
      {removal.dialog}
      {tree.items.length > 1 ? (
        <div>
          {mode(tree.mode, t('match.label', { name: label }), (next) =>
            onChange({ ...tree, mode: next }),
          )}
        </div>
      ) : null}
      {tree.items.map((item, index) => {
        const at = `${path}.items.${index}`;
        if (!isGroup(item)) {
          return (
            <PieceCard
              key={item.uid}
              {...part}
              piece={pieceOf(item.key)}
              form={item}
              path={at}
              onChange={(next) => replace(index, next)}
              onRemove={() => drop(index)}
            />
          );
        }
        const name = t('group', { number: index + 1 });
        return (
          <div
            key={item.uid}
            role="group"
            aria-label={name}
            className="flex min-w-0 flex-col gap-3 rounded-md border border-line bg-subtle p-3"
          >
            <div className="flex items-center justify-between gap-2">
              {mode(item.mode, t('match.label', { name }), (next) =>
                replace(index, { ...item, mode: next }),
              )}
              {part.disabled ? null : (
                <IconButton
                  icon="trash"
                  label={t('remove', { name })}
                  onClick={() =>
                    removal.ask({
                      what: { name },
                      effect: 'publish',
                      onConfirm: () => drop(index),
                    })
                  }
                />
              )}
            </div>
            {item.items.map((inner, position) => (
              <PieceCard
                key={inner.uid}
                {...part}
                piece={pieceOf(inner.key)}
                form={inner}
                path={`${at}.items.${position}`}
                onChange={(next) =>
                  replace(index, {
                    ...item,
                    items: item.items.map((each, place) => (place === position ? next : each)),
                  })
                }
                // An empty group says nothing, so its last condition takes the group with it.
                onRemove={() =>
                  item.items.length === 1
                    ? drop(index)
                    : replace(index, {
                        ...item,
                        items: item.items.filter((_, place) => place !== position),
                      })
                }
              />
            ))}
            {part.disabled ? null : (
              <div>
                <AddPieceMenu
                  label={t('add-to-group')}
                  pieces={pieces}
                  disabled={full}
                  onAdd={(piece) =>
                    replace(index, { ...item, items: [...item.items, newPiece(piece)] })
                  }
                />
              </div>
            )}
          </div>
        );
      })}
      {part.disabled ? null : (
        <div className="flex flex-wrap items-center gap-2">
          <AddPieceMenu
            label={t('add-condition')}
            pieces={pieces}
            disabled={full}
            onAdd={(piece) => items([...tree.items, newPiece(piece)])}
          />
          {tree.items.length === 0 ? null : (
            <AddPieceMenu
              label={t('add-group')}
              pieces={pieces}
              disabled={full}
              onAdd={(piece) =>
                items([
                  ...tree.items,
                  newGroup(newPiece(piece), tree.mode === 'all' ? 'any' : 'all'),
                ])
              }
            />
          )}
          {full ? <span className="text-sm text-fg-muted">{t('full', { max })}</span> : null}
        </div>
      )}
      {part.issues.get(path) === 'required' ? (
        <p className="m-0 text-sm text-critical-fg">{t('error.no-condition')}</p>
      ) : null}
    </div>
  );
}
