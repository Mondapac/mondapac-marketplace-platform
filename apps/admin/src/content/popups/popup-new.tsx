'use client';

import { BackLink, Button, Dialog, PageHeader } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { PopupEditor } from './popup-editor.tsx';
import { RadioCards } from './popup-fields.tsx';
import type { PopupFormState } from './popup-form.ts';
import {
  POPUP_TEMPLATES,
  startForm,
  templateFits,
  type PopupTemplate,
  type TemplateWords,
} from './popup-templates.ts';
import {
  POPUPS_PATH,
  POPUP_FORMATS,
  type PopupFormat,
  type PopupGates,
  type PopupPictureAccess,
} from './popup-types.ts';

/**
 * A new popup: first the start window (the format, which cannot be changed later, and a template
 * that fills the form), then the editor. Nothing is saved before "Save to draft".
 */
export function PopupNew({
  gates,
  csrfToken,
  zone,
  pictures,
}: {
  readonly gates: PopupGates;
  readonly csrfToken: string;
  readonly zone: string;
  readonly pictures?: PopupPictureAccess;
}) {
  const t = useTranslations('content.popups.editor');
  const [start, setStart] = useState<PopupFormState | null>(null);
  if (start !== null) {
    return (
      <PopupEditor
        popup={null}
        start={start}
        gates={gates}
        csrfToken={csrfToken}
        zone={zone}
        {...(pictures === undefined ? {} : { pictures })}
      />
    );
  }
  return (
    <div className="flex min-w-0 flex-col items-start gap-1">
      <BackLink href={POPUPS_PATH} label={t('back')} />
      <PageHeader title={t('title-new')} />
      <PopupStartDialog zone={zone} onStart={setStart} />
    </div>
  );
}

function PopupStartDialog({
  zone,
  onStart,
}: {
  readonly zone: string;
  readonly onStart: (form: PopupFormState) => void;
}) {
  const t = useTranslations('content.popups.start');
  const tformat = useTranslations('content.popups.format');
  const teditor = useTranslations('content.popups.editor');
  const router = useRouter();
  const [format, setFormat] = useState<PopupFormat>('modal');
  const [template, setTemplate] = useState<PopupTemplate>('welcome');

  /** The starting words of a template; the campaign and the category name their own headline. */
  function wordsOf(chosen: PopupTemplate): TemplateWords {
    switch (chosen) {
      case 'welcome':
        return {
          eyebrow: t('words.welcome.eyebrow'),
          headline: t('words.welcome.headline'),
          body: t('words.welcome.body'),
          ctaLabel: t('words.welcome.button'),
        };
      case 'campaign':
        return { ctaLabel: t('words.campaign.button') };
      case 'category':
        return { ctaLabel: t('words.category.button') };
      case 'delivery':
        return {
          headline: t('words.delivery.headline'),
          body: t('words.delivery.body'),
          ctaLabel: t('words.delivery.button'),
        };
      case 'announcement':
        return { ctaLabel: t('words.announcement.button') };
      case 'sign-up':
        return {
          internalName: t('words.sign-up.name'),
          headline: t('words.sign-up.headline'),
          benefits: [
            t('words.sign-up.benefit-1'),
            t('words.sign-up.benefit-2'),
            t('words.sign-up.benefit-3'),
          ],
        };
      case 'picture':
      case 'blank':
        return {};
    }
  }

  return (
    <Dialog
      open
      size="form"
      title={t('title')}
      onClose={() => router.push(POPUPS_PATH)}
      actions={
        <>
          <Button variant="secondary" onClick={() => router.push(POPUPS_PATH)}>
            {t('cancel')}
          </Button>
          <Button
            onClick={() =>
              onStart(startForm(format, template, wordsOf(template), new Date(), zone))
            }
          >
            {t('continue')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <p className="m-0 text-sm text-fg-muted">{t('intro')}</p>
        <RadioCards
          legend={t('format')}
          value={format}
          options={POPUP_FORMATS.map((each) => ({
            value: each,
            label: tformat(each),
            help: teditor(`format-help.${each}`),
          }))}
          onChange={(next) => {
            setFormat(next);
            if (!templateFits(template, next)) setTemplate('blank');
          }}
        />
        <RadioCards
          legend={t('template')}
          value={template}
          options={POPUP_TEMPLATES.map((each) => ({
            value: each,
            label: t(`templates.${each}`),
            help: t(templateFits(each, format) ? `template-help.${each}` : 'not-top-bar'),
            disabled: !templateFits(each, format),
          }))}
          onChange={setTemplate}
        />
      </div>
    </Dialog>
  );
}
