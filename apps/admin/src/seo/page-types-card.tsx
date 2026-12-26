'use client';

import {
  Badge,
  Button,
  SettingInput,
  SettingRow,
  SettingsDrawer,
  SettingsSection,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState, type ReactNode } from 'react';
import {
  BOUNDS,
  PAGE_TYPES,
  PLACEHOLDERS,
  badPlaceholder,
  hasForbiddenText,
  textLength,
  type PageTemplate,
  type PageType,
} from './types.ts';

const P = 'seo-settings.page-types';

type Templates = Readonly<Record<PageType, PageTemplate>>;

/** The reason a template text is refused, or null: too long, a bad character or a bad placeholder. */
export function templateProblem(
  type: PageType,
  text: string,
  max: number,
): 'too-long' | 'character' | 'placeholder' | null {
  if (textLength(text) > max) return 'too-long';
  if (hasForbiddenText(text)) return 'character';
  return badPlaceholder(text, PLACEHOLDERS[type]) ? 'placeholder' : null;
}

const same = (a: PageTemplate, b: PageTemplate) =>
  a.title === b.title && a.description === b.description;

/**
 * The Page types card: one row per page type, with its title and description templates ("Default"
 * where the code default is used), and a drawer to edit one row. A drawer save only changes the
 * tab's draft; the one save bar of the tab writes it.
 */
export function usePageTypes({
  templates,
  saved,
  canEdit,
  onChange,
}: {
  readonly templates: Templates;
  readonly saved: Templates;
  readonly canEdit: boolean;
  readonly onChange: (type: PageType, template: PageTemplate) => void;
}): { readonly section: ReactNode; readonly overlay: ReactNode } {
  const t = useTranslations(P);
  const tc = useTranslations('seo-settings');
  const [editing, setEditing] = useState<PageType | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [tried, setTried] = useState(false);

  function open(type: PageType) {
    setTitle(templates[type].title ?? '');
    setDescription(templates[type].description ?? '');
    setTried(false);
    setEditing(type);
  }

  const titleProblem =
    editing === null ? null : templateProblem(editing, title, BOUNDS.templateTitle);
  const descriptionProblem =
    editing === null ? null : templateProblem(editing, description, BOUNDS.templateDescription);
  const words = (type: PageType) => PLACEHOLDERS[type].map((name) => `{${name}}`).join(' ');

  function submit() {
    if (editing === null) return;
    if (titleProblem !== null || descriptionProblem !== null) {
      setTried(true);
      return;
    }
    onChange(editing, {
      title: title.trim() === '' ? null : title.trim(),
      description: description.trim() === '' ? null : description.trim(),
    });
    setEditing(null);
  }

  const shown = (text: string | null) =>
    text === null ? <span className="text-fg-muted">{t('default')}</span> : text;

  const section = (
    <SettingsSection title={t('title')} description={t('intro')}>
      <ul className="flex flex-col divide-y divide-line px-5 md:hidden">
        {PAGE_TYPES.map((type) => (
          <li key={type} className="flex flex-col gap-1 py-3 text-sm">
            <span className="flex flex-wrap items-center gap-2 font-medium">
              {t(`type.${type}`)}
              {same(templates[type], saved[type]) ? null : (
                <Badge tone="info">{tc('changed')}</Badge>
              )}
            </span>
            <span dir="ltr" className="text-start">
              <span className="text-fg-muted">{t('col.title')}: </span>
              <bdi dir="ltr">{shown(templates[type].title)}</bdi>
            </span>
            <span dir="ltr" className="text-start">
              <span className="text-fg-muted">{t('col.description')}: </span>
              <bdi dir="ltr">{shown(templates[type].description)}</bdi>
            </span>
            {canEdit ? (
              <Button
                variant="secondary"
                className="w-full"
                aria-label={t('edit-type', { type: t(`type.${type}`) })}
                onClick={() => open(type)}
              >
                {t('edit')}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto px-5 py-2 md:block">
        <table className="w-full border-collapse text-start text-sm">
          <thead>
            <tr className="border-b border-line text-fg-secondary">
              <th scope="col" className="py-2 pe-3 text-start font-medium">
                {t('col.type')}
              </th>
              <th scope="col" className="py-2 pe-3 text-start font-medium">
                {t('col.title')}
              </th>
              <th scope="col" className="py-2 pe-3 text-start font-medium">
                {t('col.description')}
              </th>
              <th scope="col" className="py-2 text-end font-medium">
                <span className="sr-only">{t('col.action')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {PAGE_TYPES.map((type) => (
              <tr key={type} className="border-b border-line align-top">
                <th scope="row" className="py-3 pe-3 text-start font-medium">
                  <span className="flex flex-wrap items-center gap-2">
                    {t(`type.${type}`)}
                    {same(templates[type], saved[type]) ? null : (
                      <Badge tone="info">{tc('changed')}</Badge>
                    )}
                  </span>
                </th>
                <td className="py-3 pe-3">
                  <bdi dir="ltr">{shown(templates[type].title)}</bdi>
                </td>
                <td className="py-3 pe-3">
                  <bdi dir="ltr">{shown(templates[type].description)}</bdi>
                </td>
                <td className="py-3 text-end">
                  {canEdit ? (
                    <Button
                      variant="secondary"
                      aria-label={t('edit-type', { type: t(`type.${type}`) })}
                      onClick={() => open(type)}
                    >
                      {t('edit')}
                    </Button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </SettingsSection>
  );
  const overlay = (
    <SettingsDrawer
      open={editing !== null}
      onClose={() => setEditing(null)}
      title={editing === null ? '' : t('drawer-title', { type: t(`type.${editing}`) })}
      description={editing === null ? undefined : t('drawer-intro', { words: words(editing) })}
      onSubmit={submit}
      dirty={
        editing !== null &&
        (title !== (templates[editing].title ?? '') ||
          description !== (templates[editing].description ?? ''))
      }
      labels={{
        close: tc('drawer.close'),
        cancel: tc('drawer.cancel'),
        submit: t('apply'),
        discardTitle: tc('drawer.discard-title'),
        discardMessage: tc('drawer.discard-message'),
        keepEditing: tc('drawer.keep-editing'),
        discard: tc('drawer.discard'),
      }}
    >
      {editing === null ? null : (
        <>
          <SettingRow
            settingId="template-title"
            label={t('field.title')}
            help={t('field.title-help', { max: BOUNDS.templateTitle })}
            error={tried && titleProblem !== null ? t(`problem.${titleProblem}`) : undefined}
          >
            <SettingInput
              name="template-title"
              dir="ltr"
              autoComplete="off"
              placeholder={t('default')}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </SettingRow>
          <SettingRow
            settingId="template-description"
            label={t('field.description')}
            help={t('field.description-help', { max: BOUNDS.templateDescription })}
            error={
              tried && descriptionProblem !== null ? t(`problem.${descriptionProblem}`) : undefined
            }
          >
            <SettingInput
              name="template-description"
              dir="ltr"
              autoComplete="off"
              placeholder={t('default')}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </SettingRow>
        </>
      )}
    </SettingsDrawer>
  );
  return { section, overlay };
}
