'use client';

import { Button, Dialog, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import {
  addressCode,
  addressOf,
  customTarget,
  itemTypeOf,
  pickOf,
  targetOfPick,
  textCode,
  type MenuCode,
} from './menu-document.ts';
import { errorText, type MenuTools } from './menu-tools.ts';
import { PictureField } from './picture-field.tsx';
import type { MenuImage, MenuTarget } from './menu-types.ts';
import { AddressFields, ItemTypeControl, TargetPicker } from './target-fields.tsx';

/** The one target of the fields below, as chosen and typed so far. */
export interface TargetDraft {
  readonly type: ReturnType<typeof itemTypeOf>;
  /** The pick of each type, so looking at another type loses nothing. */
  readonly picks: Readonly<Partial<Record<string, string>>>;
  readonly address: string;
  readonly newTab: boolean;
}
export const draftOfTarget = (target: MenuTarget | null): TargetDraft => {
  const type = target === null ? 'page' : itemTypeOf(target);
  const pick = pickOf(target);
  return {
    type,
    picks: pick === null ? {} : { [type]: pick },
    address: addressOf(target),
    newTab: target !== null && 'newTab' in target && target.newTab,
  };
};
export function targetOfDraft(
  draft: TargetDraft,
  tools: MenuTools,
): { readonly target: MenuTarget } | { readonly code: MenuCode } {
  if (draft.type === 'custom-link') {
    const code = addressCode(draft.address, tools.limits);
    return code === null ? { target: customTarget(draft.address, draft.newTab) } : { code };
  }
  const pick = draft.picks[draft.type];
  return pick === undefined ? { code: 'required' } : { target: targetOfPick(draft.type, pick) };
}

/** What an entry links to: its type, then one page, category or product, or an address. */
export function TargetFields({
  draft,
  error,
  tools,
  onChange,
}: {
  readonly draft: TargetDraft;
  readonly error?: string | undefined;
  readonly tools: MenuTools;
  readonly onChange: (next: TargetDraft) => void;
}) {
  const { type } = draft;
  const pick = draft.picks[type];
  return (
    <>
      <ItemTypeControl value={type} onChange={(next) => onChange({ ...draft, type: next })} />
      {type === 'custom-link' ? (
        <AddressFields
          address={draft.address}
          newTab={draft.newTab}
          error={error}
          onChange={(next) => onChange({ ...draft, ...next })}
        />
      ) : (
        <TargetPicker
          key={type}
          type={type}
          ids={pick === undefined ? [] : [pick]}
          max={1}
          error={error}
          categories={tools.facts.categories}
          pages={tools.pages}
          onChange={([id]) => {
            const picks = { ...draft.picks };
            if (id === undefined) delete picks[type];
            else picks[type] = id;
            onChange({ ...draft, picks });
          }}
        />
      )}
    </>
  );
}

export interface EditedLink {
  readonly label: string | null;
  readonly target: MenuTarget;
  /** Only of a tile. */
  readonly image?: MenuImage | null;
}

/**
 * One entry of a menu: what it links to and its own label, or (with `labelMax` null) the target
 * alone. A tile also has its picture. Nothing changes in the menu before Apply.
 */
export function EditLinkDialog({
  title,
  link,
  labelMax,
  tools,
  onApply,
  onClose,
}: {
  readonly title: string;
  readonly link: {
    readonly label: string | null;
    readonly target: MenuTarget | null;
    readonly image?: MenuImage | null;
  };
  readonly labelMax: number | null;
  readonly tools: MenuTools;
  readonly onApply: (next: EditedLink) => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations('content.mega-menus');
  const [label, setLabel] = useState(link.label ?? '');
  const [target, setTarget] = useState(() => draftOfTarget(link.target));
  const [image, setImage] = useState(link.image);
  const [tried, setTried] = useState(false);

  const goal = targetOfDraft(target, tools);
  const live = 'target' in goal ? tools.facts.of(goal.target) : null;
  const custom = target.type === 'custom-link';
  const labelError = labelMax === null ? null : textCode(label, labelMax, !custom);
  const altError =
    image === undefined || image === null ? null : textCode(image.alt, tools.limits.imageAlt);

  function apply() {
    setTried(true);
    if (!('target' in goal) || labelError !== null || altError !== null) return;
    onApply({
      label: label.trim() === '' ? null : label.trim(),
      target: goal.target,
      ...(image === undefined
        ? {}
        : { image: image === null ? null : { ...image, alt: image.alt.trim() } }),
    });
  }

  return (
    <Dialog
      open
      size="form"
      title={title}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button onClick={apply}>{t('apply')}</Button>
        </>
      }
    >
      <div className="flex min-w-0 flex-col gap-4">
        <TargetFields
          draft={target}
          tools={tools}
          error={
            tried && 'code' in goal ? errorText(t, goal.code, tools.limits.externalUrl) : undefined
          }
          onChange={setTarget}
        />
        {labelMax === null ? null : (
          <TextField
            label={t('link.label')}
            value={label}
            autoComplete="off"
            {...(!custom && live?.named === true ? { placeholder: live.name } : {})}
            help={custom ? t('max', { max: labelMax }) : t('link.label-help', { max: labelMax })}
            error={tried ? errorText(t, labelError, labelMax) : undefined}
            onChange={(event) => setLabel(event.target.value)}
          />
        )}
        {image === undefined ? null : (
          <PictureField
            label={t('tiles.picture')}
            help={t('tiles.picture-help')}
            image={image}
            tools={tools}
            altError={tried ? errorText(t, altError, tools.limits.imageAlt) : undefined}
            onChange={(change) => setImage((now) => change(now ?? null))}
          />
        )}
      </div>
    </Dialog>
  );
}
