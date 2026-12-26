'use client';

import { Banner, Button, CheckboxRow, Dialog, SegmentedControl } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { listText } from '../../shared/intl.ts';
import { MENU_PAGES, PagePickerField } from '../../shared/picker/page-picker-field.tsx';
import {
  SiteCategoryPickerField,
  useSiteCategories,
} from '../../shared/picker/site-category-picker-field.tsx';
import { StorePickerField } from '../../shared/picker/store-picker-field.tsx';
import { ShowcaseBrandField } from '../showcases/showcase-brand-field.tsx';
import {
  MENU_PAGES_API_PATH,
  keyOf,
  kindOf,
  type MenuPageRow,
  type MenuPages,
  type MenuSettings,
} from './menu-settings-types.ts';

/** What this admin may pick; each list has its own key at the API. */
export interface PickAccess {
  readonly pages: boolean;
  readonly sellers: boolean;
  readonly brands: boolean;
}

const TYPES = ['group', 'page', 'category', 'seller', 'brand'] as const;
type PickType = (typeof TYPES)[number];

/** One page chosen here: its name, and its choice until now (undefined: the default menu). */
export interface PickedPage {
  readonly target: string;
  readonly name: string;
  readonly current: MenuPageRow | undefined;
}

/**
 * Add pages to a menu: groups, pages, categories, stores or brands, several at once and of several
 * types. Which menu each of them has now is read before they are added, so the tab can say what
 * moves.
 */
export function AddPagesDialog({
  room,
  taken,
  groups,
  access,
  csrfToken,
  onAdd,
  onClose,
}: {
  /** How many pages the menu still takes. */
  readonly room: number;
  /** The targets already on the tab. */
  readonly taken: readonly string[];
  readonly groups: MenuSettings['choices']['groups'];
  readonly access: PickAccess;
  readonly onAdd: (pages: readonly PickedPage[]) => void;
  readonly csrfToken: string;
  readonly onClose: () => void;
}) {
  const locale = useLocale();
  const t = useTranslations('content.mega-menus');
  const categories = useSiteCategories();
  const [type, setType] = useState<PickType>('group');
  const [picks, setPicks] = useState<Readonly<Record<PickType, readonly string[]>>>({
    group: [],
    page: [],
    category: [],
    seller: [],
    brand: [],
  });
  const names = useRef(new Map<string, string>());
  const [reading, setReading] = useState(false);
  const [failed, setFailed] = useState(false);

  const types = TYPES.filter(
    (kind) =>
      (kind !== 'page' || access.pages) &&
      (kind !== 'seller' || access.sellers) &&
      (kind !== 'brand' || access.brands),
  );
  // The picks of a page and a group are targets already; the others are ids.
  const targetOf = (kind: PickType, id: string) =>
    kind === 'page' || kind === 'group' ? id : `${kind}:${id}`;
  const targets = TYPES.flatMap((kind) => picks[kind].map((id) => targetOf(kind, id)));
  const count = targets.length;
  const others = TYPES.filter((kind) => kind !== type && picks[kind].length > 0);
  const choose =
    (kind: PickType) =>
    (ids: string[], nameOf: (id: string) => string): void => {
      for (const id of ids) {
        // A name the list no longer shows was kept when it was picked.
        if (!picks[kind].includes(id)) names.current.set(targetOf(kind, id), nameOf(id));
      }
      setFailed(false);
      setPicks({ ...picks, [kind]: ids });
    };

  async function add() {
    if (count === 0 || count > room || reading) return;
    setReading(true);
    setFailed(false);
    const result = await callApi<MenuPages>(
      'GET',
      `${MENU_PAGES_API_PATH}?targets=${targets.join(',')}`,
    );
    setReading(false);
    if (!result.ok) {
      setFailed(true);
      return;
    }
    const now = new Map(result.body.items.map((row) => [row.target, row]));
    onAdd(
      targets.map((target) => ({
        target,
        name: names.current.get(target) ?? keyOf(target),
        current: now.get(target),
      })),
    );
  }

  const field = {
    label: type === 'group' ? '' : t(`shown-on.many.${type}`),
    ids: picks[type],
    max: Math.max(room - (count - picks[type].length), picks[type].length, 1),
    ordered: false,
    disabled: reading,
    excludeIds: taken
      .filter((target) => (type === 'page' ? true : kindOf(target) === type))
      .map((target) => (type === 'page' ? target : keyOf(target))),
    onChange: choose(type),
  };
  const offeredGroups = groups.filter((group) => !taken.includes(group.ref));

  return (
    <Dialog
      open
      size="form"
      title={t('shown-on.add')}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button
            disabled={count === 0 || count > room}
            loading={reading}
            onClick={() => void add()}
          >
            {t('shown-on.add-confirm', { count })}
          </Button>
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-4">
        {failed ? <Banner tone="critical">{t('shown-on.add-failed')}</Banner> : null}
        <SegmentedControl
          label={t('shown-on.type')}
          value={type}
          className="w-full [&>*]:flex-auto [&>*]:px-1.5"
          options={types.map((kind) => ({ value: kind, label: t(`shown-on.pick.${kind}`) }))}
          onChange={(next) => setType(next as PickType)}
        />
        {type === 'group' ? (
          offeredGroups.length === 0 ? (
            <p className="m-0 text-sm text-fg-muted">{t('shown-on.no-groups')}</p>
          ) : (
            <fieldset className="m-0 flex min-w-0 flex-col gap-2 border-0 p-0 max-lg:gap-0">
              <legend className="mb-2 p-0 text-sm font-medium">{t('shown-on.many.group')}</legend>
              {offeredGroups.map((group) => (
                <CheckboxRow
                  key={group.ref}
                  touch
                  label={group.title}
                  checked={picks.group.includes(group.ref)}
                  disabled={reading || (count >= room && !picks.group.includes(group.ref))}
                  onChange={(event) =>
                    choose('group')(
                      event.target.checked
                        ? [...picks.group, group.ref]
                        : picks.group.filter((ref) => ref !== group.ref),
                      () => group.title,
                    )
                  }
                />
              ))}
            </fieldset>
          )
        ) : type === 'page' ? (
          <PagePickerField key="page" {...field} reads={MENU_PAGES} />
        ) : type === 'category' ? (
          <SiteCategoryPickerField key="category" {...field} categories={categories} />
        ) : type === 'seller' ? (
          <StorePickerField
            key="seller"
            {...field}
            csrfToken={csrfToken}
            help={t('shown-on.seller-help')}
          />
        ) : (
          <ShowcaseBrandField key="brand" {...field} />
        )}
        {count > room ? (
          <p role="alert" className="m-0 text-sm text-critical-fg">
            {t('shown-on.room', { max: room })}
          </p>
        ) : null}
        {others.length > 0 ? (
          <p className="m-0 text-sm text-fg-muted">
            {t('add.also', {
              list: listText(
                others.map((kind) => t(`shown-on.count.${kind}`, { count: picks[kind].length })),
                locale,
              ),
            })}
          </p>
        ) : null}
      </div>
    </Dialog>
  );
}
