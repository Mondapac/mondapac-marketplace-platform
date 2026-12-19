'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { FooterDocument, FooterLink, LinkStatus } from './footer-form.ts';

type Mode = 'desktop' | 'mobile';

/**
 * The footer as buyers will see it, drawn from the unsaved draft. A plain mock, not the site's own
 * component: the admin panel never imports the storefront. Links to pages that are not live are
 * left out, as on the site (john's Q3).
 */
export function FooterPreview({
  document,
  statusOf,
}: {
  readonly document: FooterDocument;
  readonly statusOf: (link: FooterLink) => LinkStatus | null;
}) {
  const t = useTranslations('content.footer.preview');
  const marks = useTranslations('content.footer.payment');
  const [mode, setMode] = useState<Mode>('desktop');
  const trust = document.trustBar.shown ? document.trustBar.items.filter((item) => item.shown) : [];
  const columns = document.columns
    .map((column) => ({
      ...column,
      links: column.links.filter((link) => link.shown && statusOf(link) !== 'page-not-live'),
    }))
    .filter((column) => column.links.length > 0);
  const phone = mode === 'mobile';
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div role="group" aria-label={t('mode')} className="flex gap-2">
        {(['desktop', 'mobile'] as const).map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={mode === value}
            onClick={() => setMode(value)}
            className={`rounded-md border px-3 py-1.5 text-sm ${
              mode === value ? 'border-accent bg-accent/10 font-medium' : 'border-line'
            }`}
          >
            {t(value)}
          </button>
        ))}
      </div>
      <p className="text-sm text-fg-muted">{t('note')}</p>
      <div
        data-testid="footer-preview"
        className={`overflow-hidden rounded-md border border-line bg-muted/40 text-sm ${
          phone ? 'max-w-[360px]' : ''
        }`}
      >
        {trust.length === 0 ? null : (
          <ul
            className={`m-0 grid list-none gap-3 bg-accent/10 p-3 ${
              phone ? 'grid-cols-2' : 'grid-cols-[repeat(auto-fit,minmax(130px,1fr))]'
            }`}
          >
            {trust.map((item) => (
              <li key={item.id} className="min-w-0">
                <p className="m-0 font-medium">{phone ? item.shortTitle : item.title}</p>
                {phone ? null : <p className="m-0 text-fg-muted">{item.text}</p>}
              </li>
            ))}
          </ul>
        )}
        <div
          className={`grid gap-4 p-3 ${phone ? '' : 'grid-cols-[repeat(auto-fit,minmax(110px,1fr))]'}`}
        >
          <div className={`min-w-0 ${phone ? '' : 'col-span-full'}`}>
            <p className="m-0 font-semibold">{t('brand')}</p>
            <p className="m-0 text-fg-muted">
              {phone ? firstSentence(document.about.text) : document.about.text}
            </p>
            {document.contact.supportEmail ? <p className="m-0">{t('email')}</p> : null}
            {document.contact.deliveringTo ? <p className="m-0">{t('delivering')}</p> : null}
            {document.contact.socialLinks ? <p className="m-0">{t('social')}</p> : null}
          </div>
          {columns.map((column) => (
            <div key={column.id} className="min-w-0">
              <p className="m-0 font-semibold">
                {column.title}
                {phone ? ' ▾' : ''}
              </p>
              {phone ? null : (
                <ul className="m-0 list-none p-0">
                  {column.links.map((link) => (
                    <li key={link.id}>{link.label}</li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line p-3">
          <span>{t('company', { year: new Date().getFullYear() })}</span>
          <span className="text-fg-muted">{t('legal')}</span>
          <span className="flex flex-wrap gap-2">
            {document.bottomBar.paymentMarks.map((mark) => (
              <span key={mark} className="rounded border border-line px-1.5">
                {marks(mark as 'visa')}
              </span>
            ))}
          </span>
          {document.bottomBar.backToTop ? <span aria-hidden="true">↑</span> : null}
        </div>
      </div>
    </div>
  );
}

/** The phone shows the first sentence of the about text. */
export function firstSentence(text: string): string {
  const match = /^.*?[.!?](?=\s|$)/u.exec(text);
  return match === null ? text : match[0];
}
