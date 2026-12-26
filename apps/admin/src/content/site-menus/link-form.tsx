'use client';

import { Badge, Button, Card, IconChoiceGrid, SwitchRow, TextField } from '@mondapac/ui';
import { isSiteIconKey, SiteGlyph, SITE_ICON_KEYS } from '@mondapac/ui/site-icons';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { EditLinkDialog } from '../mega-menus/edit-link-dialog.tsx';
import { errorText, statusNote, type MenuTools } from '../mega-menus/menu-tools.ts';
import type { MenuCode } from '../mega-menus/menu-document.ts';
import type { SiteMenuLink } from './site-menu-types.ts';

/**
 * The open link of the left menu or a Browse shortcut (design v7, sample 3): where it links to, its own label, its icon,
 * whether buyers get it, and the buttons that move and remove it. Nothing is saved before Save
 * draft.
 */
export function LinkForm({
  link,
  liveName,
  labelMax,
  tools,
  errorAt,
  first,
  last,
  onChange,
  onMove,
  onRemove,
}: {
  readonly link: SiteMenuLink;
  /** The name buyers get with no label of its own; null while it is not known. */
  readonly liveName: string | null;
  readonly labelMax: number;
  readonly tools: MenuTools;
  readonly errorAt: (field: 'label' | 'target') => MenuCode | undefined;
  readonly first: boolean;
  readonly last: boolean;
  readonly onChange: (link: SiteMenuLink) => void;
  readonly onMove: (by: -1 | 1) => void;
  readonly onRemove: () => void;
}) {
  const t = useTranslations('content.site-menus');
  const tm = useTranslations('content.mega-menus');
  const { facts, disabled } = tools;
  const [linking, setLinking] = useState(false);
  const known = facts.of(link.target);
  const note = statusNote(tm, facts.statusOf(link.id, link.target));
  const custom = link.target.kind === 'path' || link.target.kind === 'external';
  const name = link.label?.trim() || liveName || known.name;
  return (
    <Card title={name}>
      <div className="flex min-w-0 flex-col gap-4">
        <div role="group" aria-label={t('item.links-to')} className="flex min-w-0 flex-col gap-1.5">
          <span className="text-sm font-medium text-fg">{t('item.links-to')}</span>
          <div className="flex min-h-(--mp-size-control) min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-line bg-muted/40 px-3 py-1.5 text-sm">
            <span className="min-w-0">
              <span className="block break-words">
                <bdi>{known.name}</bdi>
              </span>
              {known.detail === known.name ? null : (
                <span className="block text-xs break-words text-fg-muted">{known.detail}</span>
              )}
            </span>
            {note === null ? null : <Badge tone="attention">{note}</Badge>}
          </div>
          {errorAt('target') === undefined ? null : (
            <p role="alert" className="m-0 text-sm text-critical-fg">
              {errorText(tm, errorAt('target'), tools.limits.externalUrl)}
            </p>
          )}
          {disabled ? null : (
            <div>
              <Button variant="link" size="sm" onClick={() => setLinking(true)}>
                {t('item.change-link')}
              </Button>
            </div>
          )}
        </div>
        <TextField
          label={t('item.label')}
          value={link.label ?? ''}
          autoComplete="off"
          disabled={disabled}
          {...(!custom && liveName !== null ? { placeholder: liveName } : {})}
          help={custom ? tm('max', { max: labelMax }) : t('item.label-help', { max: labelMax })}
          error={errorText(tm, errorAt('label'), labelMax)}
          onChange={(event) =>
            onChange({ ...link, label: event.target.value === '' ? null : event.target.value })
          }
        />
        <IconField
          value={link.icon}
          name={`left-icon-${link.id}`}
          disabled={disabled}
          onChange={(icon) => onChange({ ...link, icon })}
        />
        <SwitchRow
          label={t('item.shown')}
          help={t('item.shown-help')}
          checked={link.shown}
          disabled={disabled}
          onCheckedChange={(shown) => onChange({ ...link, shown })}
        />
        {disabled ? null : (
          <div className="flex flex-wrap gap-2 border-t border-line pt-4">
            <Button variant="secondary" disabled={first} onClick={() => onMove(-1)}>
              {t('item.up')}
            </Button>
            <Button variant="secondary" disabled={last} onClick={() => onMove(1)}>
              {t('item.down')}
            </Button>
            <Button variant="destructive" onClick={onRemove}>
              {t('item.remove')}
            </Button>
          </div>
        )}
      </div>
      {linking ? (
        <EditLinkDialog
          title={t('item.links-to')}
          link={{ label: null, target: link.target }}
          labelMax={null}
          tools={tools}
          onClose={() => setLinking(false)}
          onApply={({ target }) => {
            setLinking(false);
            onChange({ ...link, target });
          }}
        />
      ) : null}
    </Card>
  );
}

/**
 * The icon of a link, from the site's line icons, behind a summary that shows the one chosen: the
 * whole set opens only when asked. A stored name outside the set stays as its own tile.
 */
function IconField({
  value,
  name,
  disabled,
  onChange,
}: {
  readonly value: string | null;
  readonly name: string;
  readonly disabled: boolean;
  readonly onChange: (icon: string | null) => void;
}) {
  const t = useTranslations('content.site-menus.item');
  const tn = useTranslations('content.site-menus');
  const stored = value ?? '';
  const unknown = stored !== '' && !isSiteIconKey(stored);
  const label = stored === '' ? tn('icons.none') : unknown ? stored : tn(`icons.${stored}`);
  return (
    <details className="group min-w-0 rounded-md border border-line">
      <summary className="flex min-h-(--mp-size-control) cursor-pointer items-center gap-2 px-3 text-sm">
        <span className="font-medium">{t('icon')}</span>
        <span className="flex items-center gap-1.5 text-fg-muted">
          {isSiteIconKey(stored) ? <SiteGlyph name={stored} className="size-4 shrink-0" /> : null}
          {label}
        </span>
      </summary>
      <div className="border-t border-line p-3">
        <IconChoiceGrid
          legend={t('icon')}
          name={name}
          value={stored}
          disabled={disabled}
          onChange={(icon) => onChange(icon === '' ? null : icon)}
          help={unknown ? tn('icon-unknown', { name: stored }) : undefined}
          options={[
            { value: '', label: tn('icons.none') },
            ...(unknown ? [{ value: stored, label: stored }] : []),
            ...SITE_ICON_KEYS.map((key) => ({
              value: key,
              label: tn(`icons.${key}`),
              glyph: <SiteGlyph name={key} />,
            })),
          ]}
        />
      </div>
    </details>
  );
}
