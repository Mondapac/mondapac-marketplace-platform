'use client';

import { Button, Dialog, TextField } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { listText } from '../../shared/intl.ts';
import { addressCode, customTarget, targetOfPick, textCode } from './menu-document.ts';
import { errorText, type MenuTools } from './menu-tools.ts';
import type { MenuItemType, MenuTarget } from './menu-types.ts';
import { AddressFields, ItemTypeControl, TargetPicker } from './target-fields.tsx';

/** One thing to add: an item with no target only opens a panel (the bar). */
export interface NewEntry {
  readonly target: MenuTarget | null;
  readonly label: string | null;
}

const PICKED = ['page', 'category', 'product'] as const;
type PickedType = (typeof PICKED)[number];

/**
 * Add items (design sample 3): several pages, categories or products ticked in one dropdown, or
 * one custom link. Each pick becomes an entry at the end of the section, in the order picked. The
 * picks of the other types stay while the admin looks at one, and are added with it.
 */
export function AddItemsDialog({
  room,
  labelMax,
  bare = false,
  tools,
  onAdd,
  onClose,
}: {
  /** How many entries the section still takes. */
  readonly room: number;
  readonly labelMax: number;
  /** A custom item may be without a link (it only opens a panel). */
  readonly bare?: boolean;
  readonly tools: MenuTools;
  readonly onAdd: (entries: readonly NewEntry[]) => void;
  readonly onClose: () => void;
}) {
  const locale = useLocale();
  const t = useTranslations('content.mega-menus');
  const [type, setType] = useState<MenuItemType>('page');
  const [picks, setPicks] = useState<Readonly<Record<PickedType, readonly string[]>>>({
    page: [],
    category: [],
    product: [],
  });
  const [label, setLabel] = useState('');
  const [link, setLink] = useState({ address: '', newTab: false });
  const [tried, setTried] = useState(false);

  const custom = label.trim() !== '' || link.address.trim() !== '';
  const picked = PICKED.flatMap((kind) =>
    picks[kind].map((id): NewEntry => ({ target: targetOfPick(kind, id), label: null })),
  );
  const count = picked.length + (custom ? 1 : 0);
  const labelError = custom || type === 'custom-link' ? textCode(label, labelMax) : null;
  const addressError =
    (custom || type === 'custom-link') && !(bare && link.address.trim() === '')
      ? addressCode(link.address, tools.limits)
      : null;
  const others = PICKED.filter((kind) => kind !== type && picks[kind].length > 0);

  function add() {
    setTried(true);
    if (custom && (labelError !== null || addressError !== null)) {
      setType('custom-link');
      return;
    }
    if (count === 0) return;
    onAdd([
      ...picked,
      ...(custom
        ? [
            {
              label: label.trim(),
              target: link.address.trim() === '' ? null : customTarget(link.address, link.newTab),
            },
          ]
        : []),
    ]);
  }

  return (
    <Dialog
      open
      size="form"
      title={t('add.title')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button disabled={count === 0 || count > room} onClick={add}>
            {t('add.confirm', { count })}
          </Button>
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-4">
        <ItemTypeControl value={type} onChange={setType} />
        {type === 'custom-link' ? (
          <>
            <TextField
              label={t('link.label')}
              value={label}
              autoComplete="off"
              help={t('max', { max: labelMax })}
              error={tried ? errorText(t, labelError, labelMax) : undefined}
              onChange={(event) => setLabel(event.target.value)}
            />
            <AddressFields
              {...link}
              optional={bare}
              error={tried ? errorText(t, addressError, tools.limits.externalUrl) : undefined}
              onChange={setLink}
            />
            {custom && count > room ? (
              <p role="alert" className="m-0 text-sm text-critical-fg">
                {t('add.full', { max: room })}
              </p>
            ) : null}
          </>
        ) : (
          <TargetPicker
            key={type}
            type={type}
            ids={picks[type]}
            max={Math.max(room - (count - picks[type].length), picks[type].length, 1)}
            categories={tools.facts.categories}
            pages={tools.pages}
            onChange={(ids) => setPicks({ ...picks, [type]: ids })}
          />
        )}
        {others.length > 0 || (custom && type !== 'custom-link') ? (
          <p className="m-0 text-sm text-fg-muted">
            {t('add.also', {
              list: listText(
                [
                  ...others.map((kind) => t(`add.count-${kind}`, { count: picks[kind].length })),
                  ...(custom && type !== 'custom-link' ? [t('add.count-custom-link')] : []),
                ],
                locale,
              ),
            })}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
