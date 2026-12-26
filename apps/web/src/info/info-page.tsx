import { getLocale, getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { Fragment, useId, type ReactNode } from 'react';
import { languageTag } from '../i18n/locale.ts';
import { languageCodeOf } from '../storefront/language-query.ts';
import { formatInstantDay } from '../format/instant.ts';
import { Icon } from '../icons/icon.tsx';
import { Picture } from '../storefront/picture.tsx';
import { LayoutSections } from '../home/layout-sections.tsx';
import type { LayoutSection } from '../storefront/page-layout.ts';
import type { HomeSection } from '../storefront/types.ts';
import { EnglishOnlyPage } from './english-only.tsx';
import type {
  InfoBlock,
  InfoFaq,
  InfoPageContent,
  InfoSection,
  InfoSpan,
} from '../storefront/info-page-source.ts';

// One information page as the admin published it (footer pages design v3): its name, "Last
// updated" (and the version on a legal page), the body sections in order, then the questions as
// native details elements, which open and close without JavaScript. The text is the admin's,
// in the buyer's language where a Reviewed translation exists; `dir="auto"` keeps each line reading the
// right way round. A legal page is English in every language (ADR-0068 decision 7): its text is marked
// so, under one line that says it in the buyer's language.

/** A span is text, or a link when it has a safe href (checked in info-page-source.ts). */
/** Punctuation that sits against the word before it. */
const CLOSING = /^[.,;:!?…)\]»،؛؟]/u;

function Spans({ spans }: { readonly spans: readonly InfoSpan[] }) {
  return (
    <>
      {spans.map((span, i) => (
        <Fragment key={i}>
          {/* Parts are saved trimmed: a space between them, none before closing punctuation. */}
          {i > 0 && !CLOSING.test(span.text) ? ' ' : null}
          {span.href === undefined ? (
            span.text
          ) : span.href.startsWith('/') ? (
            <Link href={span.href}>{span.text}</Link>
          ) : (
            <a href={span.href} rel="noopener noreferrer">
              {span.text}
            </a>
          )}
        </Fragment>
      ))}
    </>
  );
}

function Block({ block }: { readonly block: InfoBlock }) {
  switch (block.type) {
    case 'heading':
      return block.level === 2 ? (
        <h2 dir="auto">{block.text}</h2>
      ) : (
        <h3 dir="auto">{block.text}</h3>
      );
    case 'paragraph':
      return (
        <p dir="auto">
          <Spans spans={block.spans} />
        </p>
      );
    case 'list':
      return (
        <ul>
          {block.items.map((item, i) => (
            <li key={i} dir="auto">
              <Spans spans={item} />
            </li>
          ))}
        </ul>
      );
  }
}

/** One text or image-and-text section, as an information page draws it. */
export function InfoSectionView({ section }: { readonly section: InfoSection }) {
  if (section.kind === 'text') {
    return (
      <section className={section.align === 'center' ? 'info-text info-center' : 'info-text'}>
        {section.blocks.map((block, i) => (
          <Block key={i} block={block} />
        ))}
        {section.action === undefined ? null : (
          <Link className="btn ghost" href={section.action.href}>
            {section.action.label}
          </Link>
        )}
      </section>
    );
  }
  return (
    <section
      className={`info-media${section.imageSide === 'end' ? ' end' : ''}${section.imageShare === 'third' ? ' third' : ''}`}
    >
      {section.image === undefined ? null : (
        // A ready-made picture of the buyer app or one of the library, never an outside URL.
        <Picture
          src={section.image.src}
          set={section.image.set}
          alt={section.image.alt}
          loading="lazy"
        />
      )}
      <div>
        {section.heading === undefined ? null : <h2 dir="auto">{section.heading}</h2>}
        {section.body.length === 0 ? null : (
          <p dir="auto">
            <Spans spans={section.body} />
          </p>
        )}
        {section.action === undefined ? null : (
          <Link className="btn ghost" href={section.action.href}>
            {section.action.label}
          </Link>
        )}
      </div>
    </section>
  );
}

/** The questions as native details elements, which open and close without JavaScript. */
export function InfoFaqSection({
  faq,
  faqLabel,
}: {
  readonly faq: InfoFaq;
  readonly faqLabel: ReactNode;
}) {
  // One id per list: a page may hold several question modules.
  const titleId = useId();
  return (
    <section className="info-faq" aria-labelledby={titleId}>
      <h2 id={titleId} dir="auto">
        {faq.title ?? faqLabel}
      </h2>
      <div className="sg-faq">
        {faq.items.map((item, i) => (
          <details key={i}>
            <summary dir="auto">
              {item.question}
              <Icon name="chevd" />
            </summary>
            <p dir="auto">
              <Spans spans={item.answer} />
            </p>
          </details>
        ))}
      </div>
    </section>
  );
}

/** The sections of a page in order, then its questions as native details (no script needed). */
export function InfoBody({
  sections,
  faq,
  faqLabel,
}: {
  readonly sections: readonly InfoSection[];
  readonly faq: InfoFaq | null;
  /** The heading of the questions when the page names none. */
  readonly faqLabel: ReactNode;
}) {
  return (
    <>
      {sections.map((section) => (
        <InfoSectionView key={section.id} section={section} />
      ))}
      {faq === null ? null : <InfoFaqSection faq={faq} faqLabel={faqLabel} />}
    </>
  );
}

/** The sections of a page that has a layout, in its sections and columns. */
function InfoLayoutBody({
  content,
  layout,
  faqLabel,
}: {
  readonly content: InfoPageContent;
  readonly layout: readonly LayoutSection[];
  readonly faqLabel: ReactNode;
}) {
  const placed: HomeSection[] = content.sections.map((section) => ({
    kind: 'text',
    section,
    placement: section.id,
  }));
  if (content.faq !== null && content.faqId !== undefined) {
    placed.push({ kind: 'faq', faq: content.faq, placement: content.faqId });
  }
  return (
    <LayoutSections
      layout={layout}
      sections={placed}
      draw={(drawn) =>
        drawn.map((section, index) =>
          section.kind === 'text' ? (
            <InfoSectionView key={index} section={section.section} />
          ) : section.kind === 'faq' ? (
            <InfoFaqSection key={index} faq={section.faq} faqLabel={faqLabel} />
          ) : null,
        )
      }
    />
  );
}

export async function InfoPage({
  name,
  content,
  legal,
  showHelp,
  top,
  bottom,
}: {
  /** The page's name in the buyer's language (the footer's own label). */
  readonly name: string;
  readonly content: InfoPageContent;
  /** A legal page shows its version beside "Last updated", and its text in English only. */
  readonly legal: boolean;
  /** "Still need help?" at the end; not on the Help centre itself or the contact page. */
  readonly showHelp: boolean;
  /** Shown under the name, before the admin's text (the "Help with order" box). */
  readonly top?: ReactNode;
  /** Shown after the admin's text and questions (the contact form). */
  readonly bottom?: ReactNode;
}) {
  const [t, locale] = await Promise.all([getTranslations('info-page'), getLocale()]);
  const updated =
    content.publishedAt === null
      ? null
      : t('updated', { date: formatInstantDay(content.publishedAt, locale) });
  const meta = [legal ? t('version', { version: String(content.versionNo) }) : null, updated]
    .filter((part) => part !== null)
    .join(' · ');
  const english = legal && languageCodeOf(locale) !== null;
  // The one built-in text among the admin's: it stays in the buyer's language.
  const faqLabel = english ? (
    <span lang={languageTag(locale)} dir="auto">
      {t('faq')}
    </span>
  ) : (
    t('faq')
  );
  const body =
    content.layout === undefined ? (
      <InfoBody sections={content.sections} faq={content.faq} faqLabel={faqLabel} />
    ) : (
      <InfoLayoutBody content={content} layout={content.layout} faqLabel={faqLabel} />
    );
  return (
    <article className="state policy info-page">
      <h1>{name}</h1>
      {meta === '' ? null : (
        <p className="info-meta">
          <small>{meta}</small>
        </p>
      )}
      {top}
      {english ? (
        <>
          <EnglishOnlyPage />
          <div className="info-english" lang="en" dir="ltr">
            {body}
          </div>
        </>
      ) : (
        body
      )}
      {bottom}
      {showHelp ? (
        <section className="info-help" aria-labelledby="info-help-title">
          <h2 id="info-help-title">{t('help-title')}</h2>
          <div className="actions">
            <Link className="btn ghost" href="/help">
              {t('help-link')}
            </Link>
            <Link className="btn ghost" href="/help/contact">
              {t('contact-link')}
            </Link>
          </div>
        </section>
      ) : null}
    </article>
  );
}

/** The page could not be read: say so, with Try again (a plain link to the same page). */
export async function InfoFailed({ name, path }: { readonly name: string; readonly path: string }) {
  const t = await getTranslations('info-page');
  return (
    <div className="state" role="alert">
      <h1>{name}</h1>
      <p>{t('failed')}</p>
      <div className="actions">
        <a className="btn" href={path}>
          {t('try-again')}
        </a>
        <Link className="btn ghost" href="/">
          {t('home')}
        </Link>
      </div>
    </div>
  );
}
