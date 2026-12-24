'use client';

import { ActionMenu, Badge, Banner, IconButton } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useConfirmRemove } from '../../shared/confirm-remove.tsx';
import type { PieceForm } from './draft-form.ts';
import { PieceFields, type PartProps } from './piece-fields.tsx';
import type { Piece } from './types.ts';

/** One condition or benefit in the draft: its name, its state, its controls and Remove. */
export function PieceCard({
  piece,
  form,
  path,
  onChange,
  onRemove,
  ...part
}: PartProps & {
  /** Undefined when the library no longer has the piece. */
  readonly piece: Piece | undefined;
  readonly form: PieceForm;
  readonly path: string;
  readonly onChange: (form: PieceForm) => void;
  /** Absent: the piece cannot be taken out here. */
  readonly onRemove?: () => void;
}) {
  const t = useTranslations('memberships.builder');
  const name = piece?.label ?? form.key;
  const removal = useConfirmRemove();
  return (
    <div
      role="group"
      aria-label={name}
      className="flex min-w-0 flex-col gap-3 rounded-md border border-line bg-surface p-4"
    >
      {removal.dialog}
      <div className="flex min-h-(--mp-size-control-sm) items-center gap-2">
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <span className="font-medium wrap-anywhere text-fg">{name}</span>
          {piece !== undefined && piece.state !== 'available' ? (
            <Badge tone="neutral">{t('not-available')}</Badge>
          ) : null}
        </span>
        {part.disabled || onRemove === undefined ? null : (
          <IconButton
            icon="trash"
            label={t('remove', { name })}
            onClick={() => removal.ask({ what: { name }, effect: 'publish', onConfirm: onRemove })}
          />
        )}
      </div>
      {piece === undefined ? (
        <Banner tone="attention">{t('unknown-piece.body')}</Banner>
      ) : (
        <PieceFields
          {...part}
          piece={piece}
          form={form}
          path={path}
          onChange={(fields) => onChange({ ...form, fields })}
        />
      )}
      {part.issues.has(`${path}.key`) && piece !== undefined ? (
        <p className="m-0 text-sm text-critical-fg">{t('error.refused-piece')}</p>
      ) : null}
    </div>
  );
}

/**
 * The Add menu over the library. A piece that does not work yet is listed, so the admin sees what
 * is coming, and cannot be picked; a benefit that is in the plan already cannot be added twice.
 */
export function AddPieceMenu({
  label,
  pieces,
  taken = [],
  disabled = false,
  onAdd,
}: {
  readonly label: string;
  readonly pieces: readonly Piece[];
  readonly taken?: readonly string[];
  readonly disabled?: boolean;
  readonly onAdd: (piece: Piece) => void;
}) {
  const t = useTranslations('memberships.builder');
  return (
    <ActionMenu
      label={label}
      disabled={disabled}
      items={pieces.map((piece) => {
        const why = taken.includes(piece.key)
          ? t('already-in-plan')
          : piece.state === 'available'
            ? null
            : t('not-available');
        return {
          id: piece.key,
          label: piece.label,
          ...(why === null ? {} : { description: why, disabled: true }),
          onSelect: () => onAdd(piece),
        };
      })}
    />
  );
}
