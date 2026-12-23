'use client';

import { Button, Dialog, TextField } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { TargetFields, draftOfTarget, targetOfDraft } from './edit-link-dialog.tsx';
import { freshId, textCode } from './menu-document.ts';
import { errorText, type MenuTools } from './menu-tools.ts';
import type { MenuBanner, MenuImage } from './menu-types.ts';
import { PictureField } from './picture-field.tsx';

/** The banner beside the columns: a picture with a title, a short text and one link. */
export function BannerDialog({
  banner,
  tools,
  onApply,
  onClose,
}: {
  readonly banner: MenuBanner | null;
  readonly tools: MenuTools;
  readonly onApply: (banner: MenuBanner) => void;
  readonly onClose: () => void;
}) {
  const t = useTranslations('content.mega-menus');
  const { limits } = tools;
  const [image, setImage] = useState<MenuImage | null>(banner?.image ?? null);
  const [title, setTitle] = useState(banner?.title ?? '');
  const [text, setText] = useState(banner?.text ?? '');
  const [linkLabel, setLinkLabel] = useState(banner?.linkLabel ?? '');
  const [target, setTarget] = useState(() => draftOfTarget(banner?.target ?? null));
  const [tried, setTried] = useState(false);

  const goal = targetOfDraft(target, tools);
  const codes = {
    alt: image === null ? null : textCode(image.alt, limits.imageAlt),
    title: textCode(title, limits.bannerTitle),
    text: textCode(text, limits.bannerText, true),
    linkLabel: textCode(linkLabel, limits.bannerLinkLabel),
  };
  const say = (code: (typeof codes)['title'], max: number) =>
    tried ? errorText(t, code, max) : undefined;

  function apply() {
    setTried(true);
    if (image === null || !('target' in goal)) return;
    if (Object.values(codes).some((code) => code !== null)) return;
    onApply({
      id: banner?.id ?? freshId('banner'),
      image: { ref: image.ref, alt: image.alt.trim() },
      title: title.trim(),
      text: text.trim() === '' ? null : text.trim(),
      linkLabel: linkLabel.trim(),
      target: goal.target,
    });
  }

  return (
    <Dialog
      open
      size="form"
      title={t('banner.title')}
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
        <PictureField
          label={t('banner.picture')}
          help={t('banner.picture-help')}
          image={image}
          tools={tools}
          error={tried && image === null ? t('banner.picture-required') : undefined}
          altError={say(codes.alt, limits.imageAlt)}
          onChange={setImage}
        />
        <TextField
          label={t('banner.heading')}
          value={title}
          autoComplete="off"
          help={t('max', { max: limits.bannerTitle })}
          error={say(codes.title, limits.bannerTitle)}
          onChange={(event) => setTitle(event.target.value)}
        />
        <TextField
          label={t('banner.text')}
          optionalLabel={t('optional')}
          value={text}
          autoComplete="off"
          help={t('max', { max: limits.bannerText })}
          error={say(codes.text, limits.bannerText)}
          onChange={(event) => setText(event.target.value)}
        />
        <TextField
          label={t('banner.link-label')}
          value={linkLabel}
          autoComplete="off"
          help={t('max', { max: limits.bannerLinkLabel })}
          error={say(codes.linkLabel, limits.bannerLinkLabel)}
          onChange={(event) => setLinkLabel(event.target.value)}
        />
        <TargetFields
          draft={target}
          tools={tools}
          error={tried && 'code' in goal ? errorText(t, goal.code, limits.externalUrl) : undefined}
          onChange={setTarget}
        />
      </div>
    </Dialog>
  );
}
