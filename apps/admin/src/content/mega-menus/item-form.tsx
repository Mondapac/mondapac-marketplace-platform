'use client';

import { Badge, Button, Card, IconChoiceGrid, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRef, useState, type ReactNode } from 'react';
import { useConfirmRemove } from '../../shared/confirm-remove.tsx';
import { ColumnsPanelFields } from './columns-panel.tsx';
import { EditLinkDialog } from './edit-link-dialog.tsx';
import { LinkList } from './link-list.tsx';
import { newLink, newTile, panelOfKind, type MenuCode } from './menu-document.ts';
import { errorText, nameOf, statusNote, type MenuTools } from './menu-tools.ts';
import type { MenuBarItem, MenuPanel, MenuPanelKind } from './menu-types.ts';

const KINDS = ['none', 'columns', 'columns-banner', 'tiles', 'list'] as const;

/** One item of the bar: its label, its link and what opens under it. */
export function ItemForm({
  item,
  column,
  tools,
  errorAt,
  onColumn,
  onChange,
  onRemove,
}: {
  readonly item: MenuBarItem;
  /** The open column of its panel. */
  readonly column: string | null;
  readonly tools: MenuTools;
  /** The problem at a place inside the item, such as `label`. */
  readonly errorAt: (path: string) => MenuCode | undefined;
  readonly onColumn: (columnId: string | null) => void;
  readonly onChange: (item: MenuBarItem) => void;
  readonly onRemove: () => void;
}) {
  const t = useTranslations('content.mega-menus');
  const { facts, limits, disabled } = tools;
  const [linking, setLinking] = useState(false);
  const removal = useConfirmRemove();
  const [refusal, setRefusal] = useState<string | undefined>(undefined);
  const earlier = useRef<Partial<Record<MenuPanelKind, MenuPanel>>>({});
  const known = item.target === null ? null : facts.of(item.target);
  const note = item.target === null ? null : statusNote(t, facts.statusOf(item.id, item.target));
  const { panel } = item;

  const choose = (kind: string) => {
    setRefusal(undefined);
    if (panel !== null) earlier.current[panel.kind] = panel;
    // Both kinds of columns hold the same ones: the last edited are what comes back.
    if (panel?.kind === 'columns-banner') {
      earlier.current.columns = { kind: 'columns', columns: panel.columns };
    }
    if (kind === 'none') {
      onChange({ ...item, panel: null });
      return;
    }
    const next = panelOfKind(kind as MenuPanelKind, panel, earlier.current);
    // The banner takes the room of a column.
    if (next.kind === 'columns-banner' && next.columns.length > limits.columnsWithBanner) {
      setRefusal(t('panel.too-many-columns', { max: limits.columnsWithBanner }));
      return;
    }
    onChange({ ...item, panel: next });
  };

  return (
    <Card title={nameOf(item, facts, t('item.unnamed'))}>
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <TextField
          label={t('item.label')}
          value={item.label ?? ''}
          autoComplete="off"
          disabled={disabled}
          {...(known?.named === true ? { placeholder: known.name } : {})}
          help={
            known?.named === true
              ? t('link.label-help', { max: limits.itemLabel })
              : t('max', { max: limits.itemLabel })
          }
          error={errorText(t, errorAt('label'), limits.itemLabel)}
          onChange={(event) =>
            onChange({ ...item, label: event.target.value === '' ? null : event.target.value })
          }
        />
        <div
          role="group"
          aria-label={t(panel === null ? 'item.links-to' : 'item.see-all')}
          className="flex min-w-0 flex-col gap-1.5"
        >
          <span className="text-sm font-medium text-fg">
            {t(panel === null ? 'item.links-to' : 'item.see-all')}
          </span>
          <div className="flex min-h-(--mp-size-control) min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-line bg-muted/40 px-3 py-1.5 text-sm">
            {known === null ? (
              <span className="text-fg-muted">{t('item.no-link')}</span>
            ) : (
              <span className="min-w-0">
                <span className="block break-words">
                  <bdi>{known.name}</bdi>
                </span>
                {known.detail === known.name ? null : (
                  <span className="block text-xs break-words text-fg-muted">{known.detail}</span>
                )}
              </span>
            )}
            {note === null ? null : <Badge tone="attention">{note}</Badge>}
          </div>
          {disabled ? null : (
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              <Button variant="link" size="sm" onClick={() => setLinking(true)}>
                {known === null ? t('item.choose-link') : t('item.change-link')}
              </Button>
              {known === null ? null : (
                <Button
                  variant="link"
                  size="sm"
                  onClick={() =>
                    removal.ask({
                      what: { thing: 'link' },
                      effect: 'publish',
                      onConfirm: () => onChange({ ...item, target: null }),
                    })
                  }
                >
                  {t('item.remove-link')}
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
      <IconChoiceGrid
        legend={t('panel.title')}
        name={`panel-${item.id}`}
        value={panel?.kind ?? 'none'}
        disabled={disabled}
        error={refusal}
        options={KINDS.map((kind) => ({
          value: kind,
          label: t(`panel.${kind}`),
          glyph: <PanelGlyph kind={kind} />,
        }))}
        onChange={choose}
      />
      {panel?.kind === 'columns' || panel?.kind === 'columns-banner' ? (
        <ColumnsPanelFields
          panel={panel}
          max={panel.kind === 'columns' ? limits.columns : limits.columnsWithBanner}
          open={column}
          tools={tools}
          errorAt={(path) => errorAt(`panel.${path}`)}
          onOpen={onColumn}
          onChange={(next) => onChange({ ...item, panel: next })}
        />
      ) : null}
      {panel?.kind === 'tiles' ? (
        <LinkList
          heading={t('tiles.title')}
          note={t('tiles.help', { min: limits.minTiles, max: limits.tiles })}
          links={panel.tiles}
          max={limits.tiles}
          tools={tools}
          rowOf={(tile, row) => ({
            ...row,
            image:
              tile.image === null
                ? facts.of(tile.target).picture
                : tools.pictureUrl(tile.image.ref),
          })}
          make={({ target, label }) => newTile(target, label)}
          onChange={(tiles) => onChange({ ...item, panel: { ...panel, tiles } })}
        />
      ) : null}
      {panel?.kind === 'list' ? (
        <LinkList
          heading={t('short-list')}
          links={panel.links}
          max={limits.listLinks}
          tools={tools}
          make={({ target, label }) => newLink(target, label)}
          onChange={(links) => onChange({ ...item, panel: { ...panel, links } })}
        />
      ) : null}
      {disabled ? null : (
        <div className="border-t border-line pt-4">
          <Button
            variant="destructive"
            onClick={() =>
              removal.ask({
                what: { name: nameOf(item, facts, t('item.unnamed')) },
                effect: 'publish',
                onConfirm: onRemove,
              })
            }
          >
            {t('item.remove')}
          </Button>
        </div>
      )}
      {removal.dialog}
      {linking ? (
        <EditLinkDialog
          title={t(panel === null ? 'item.links-to' : 'item.see-all')}
          link={{ label: null, target: item.target }}
          labelMax={null}
          tools={tools}
          onClose={() => setLinking(false)}
          onApply={({ target }) => {
            setLinking(false);
            onChange({ ...item, target });
          }}
        />
      ) : null}
    </Card>
  );
}

/** A small drawing of each kind of panel. */
function PanelGlyph({ kind }: { readonly kind: (typeof KINDS)[number] }): ReactNode {
  const bar = 'rounded-xs bg-current opacity-60';
  const box = 'flex h-6 w-12 gap-1';
  switch (kind) {
    case 'none':
      return (
        <span aria-hidden="true" className={`${box} items-center`}>
          <span className={`h-1 w-full ${bar}`} />
        </span>
      );
    case 'columns':
      return (
        <span aria-hidden="true" className={box}>
          {[0, 1, 2, 3].map((n) => (
            <span key={n} className={`flex-1 ${bar}`} />
          ))}
        </span>
      );
    case 'columns-banner':
      return (
        <span aria-hidden="true" className={box}>
          <span className={`w-2 ${bar}`} />
          <span className={`w-2 ${bar}`} />
          <span className="flex-1 rounded-xs bg-current" />
        </span>
      );
    case 'tiles':
      return (
        <span aria-hidden="true" className="grid h-6 w-12 grid-cols-3 gap-1">
          {[0, 1, 2, 3, 4, 5].map((n) => (
            <span key={n} className={bar} />
          ))}
        </span>
      );
    case 'list':
      return (
        <span aria-hidden="true" className="flex h-6 w-5 flex-col justify-between">
          {[0, 1, 2, 3].map((n) => (
            <span key={n} className={`h-1 ${bar}`} />
          ))}
        </span>
      );
  }
}
