'use client';

import { Button, IconButton, type SearchSelectOption } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState, type ReactNode } from 'react';
import { PickedList } from '../../shared/picker/picked-list.tsx';
import { AddItemsDialog, type NewEntry } from './add-items-dialog.tsx';
import { EditLinkDialog, type EditedLink } from './edit-link-dialog.tsx';
import { byIds, patchById } from './menu-document.ts';
import { rowOfLink, type MenuTools } from './menu-tools.ts';
import type { MenuLink } from './menu-types.ts';

/**
 * The entries of one place of a menu (an own-links column, the picture tiles, a short list): drag,
 * Up and Down, Edit and Remove on each, and Add items at the end.
 */
export function LinkList<T extends MenuLink>({
  heading,
  links,
  max,
  tools,
  rowOf,
  make,
  error,
  note,
  onChange,
}: {
  readonly heading: string;
  readonly links: readonly T[];
  readonly max: number;
  readonly tools: MenuTools;
  /** How a row looks when it is more than a link (a tile's picture). */
  readonly rowOf?: (link: T, row: SearchSelectOption) => SearchSelectOption;
  readonly make: (entry: NewEntry & { readonly target: MenuLink['target'] }) => T;
  readonly error?: string | undefined;
  readonly note?: ReactNode;
  readonly onChange: (links: readonly T[]) => void;
}) {
  const t = useTranslations('content.mega-menus');
  const box = useRef<HTMLDivElement>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const edited = links.find((link) => link.id === editing);
  const room = Math.min(max - links.length, tools.room);
  const rows = links.map((link) => {
    const row = rowOfLink(link, tools, t);
    return rowOf === undefined ? row : rowOf(link, row);
  });
  const labels = new Map(rows.map((row) => [row.value, row.label]));

  return (
    <div ref={box} className="flex min-w-0 flex-col gap-2" role="group" aria-label={heading}>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm font-medium text-fg">{heading}</span>
        <span className="shrink-0 text-sm text-fg-muted">
          {t('count', { count: links.length, max })}
        </span>
      </div>
      {note === undefined ? null : <p className="m-0 text-sm text-fg-muted">{note}</p>}
      <PickedList
        rows={rows}
        detailed
        ordered
        confirmRemoval="publish"
        disabled={tools.disabled}
        emptyFocus={box}
        controls={(id) => (
          <IconButton
            icon="pencil"
            label={t('edit-named', { name: labels.get(id) ?? '' })}
            data-control="edit"
            disabled={tools.disabled}
            className="max-sm:size-11"
            onClick={() => setEditing(id)}
          />
        )}
        onChange={(ids) => onChange(byIds(links, ids))}
      />
      {error === undefined ? null : (
        <p role="alert" className="m-0 text-sm text-critical-fg">
          {error}
        </p>
      )}
      <div>
        <Button
          variant="secondary"
          data-empty-focus
          disabled={tools.disabled || room <= 0}
          onClick={() => setAdding(true)}
        >
          {t('add.open')}
        </Button>
        {room <= 0 && links.length < max ? (
          <span className="ms-2 text-sm text-fg-muted">
            {t('links-full', { max: tools.limits.links })}
          </span>
        ) : null}
      </div>
      {adding ? (
        <AddItemsDialog
          room={room}
          labelMax={tools.limits.linkLabel}
          tools={tools}
          onClose={() => setAdding(false)}
          onAdd={(entries) => {
            setAdding(false);
            onChange([
              ...links,
              ...entries.flatMap(({ target, label }) =>
                target === null ? [] : [make({ target, label })],
              ),
            ]);
          }}
        />
      ) : null}
      {edited === undefined ? null : (
        <EditLinkDialog
          title={t('edit.title')}
          link={edited}
          labelMax={tools.limits.linkLabel}
          tools={tools}
          onClose={() => setEditing(null)}
          onApply={(next: EditedLink) => {
            setEditing(null);
            onChange(patchById(links, edited.id, (link) => ({ ...link, ...next })));
          }}
        />
      )}
    </div>
  );
}
