import { useTranslations } from 'next-intl';
import { Fragment } from 'react';
import type { TermsBlock, TermsSpan } from './seller-terms.ts';

/** Punctuation that sits against the word before it (the parts of a line are saved trimmed). */
const CLOSING = /^[.,;:!?…)\]»،؛؟]/u;

function Spans({ spans }: { readonly spans: readonly TermsSpan[] }) {
  return spans.map((span, index) => (
    <Fragment key={index}>
      {index > 0 && !CLOSING.test(span.text) ? ' ' : null}
      {span.href === null ? (
        span.text
      ) : (
        <a
          href={span.href}
          target="_blank"
          rel="noopener noreferrer"
          className="text-link underline underline-offset-2"
        >
          {span.text}
        </a>
      )}
    </Fragment>
  ));
}

/** The whole text of the Seller terms, as text only: no markup of the page reaches the panel. */
export function SellerTermsBody({ blocks }: { readonly blocks: readonly TermsBlock[] }) {
  const t = useTranslations('sellers.submit');
  return (
    <div className="flex flex-col gap-3 wrap-anywhere">
      {blocks.map((block, index) => {
        switch (block.type) {
          case 'heading':
            return block.level === 2 ? (
              <h3 key={index} dir="auto" className="mt-2 font-semibold text-fg first:mt-0">
                {block.text}
              </h3>
            ) : (
              <h4 key={index} dir="auto" className="text-sm font-semibold text-fg">
                {block.text}
              </h4>
            );
          case 'paragraph':
            return (
              <p key={index} dir="auto">
                <Spans spans={block.spans} />
              </p>
            );
          case 'show-all':
            return (
              <p key={index}>
                <a
                  href={block.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={t('agree.show-all-of', { title: block.title })}
                  className="text-link underline underline-offset-2"
                >
                  {t('agree.show-all')}
                </a>
              </p>
            );
          case 'list':
            return (
              <ul key={index} className="flex list-disc flex-col gap-1 ps-5">
                {block.items.map((item, at) => (
                  <li key={at} dir="auto">
                    <Spans spans={item} />
                  </li>
                ))}
              </ul>
            );
        }
      })}
    </div>
  );
}
