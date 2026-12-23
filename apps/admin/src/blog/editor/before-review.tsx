'use client';

import { useTranslations } from 'next-intl';
import type { Finding } from './types.ts';

/** Where the editor's own checks list stands: the API's findings of the saved draft. */
export type LiveChecks =
  | { readonly state: 'loading' }
  | { readonly state: 'failed' }
  | { readonly state: 'ready'; readonly findings: readonly Finding[] };

const TITLE_PATHS = ['title', 'excerpt'];
const COVER_PATHS = ['coverImageId', 'coverAlt'];
const COVER_CODES = ['cover-missing', 'cover-alt-missing'];
const TITLE_CODES = ['excerpt-missing'];

/** A finding about the title and excerpt, or about the cover. */
const isTitleFinding = (finding: Finding): boolean =>
  TITLE_CODES.includes(finding.code) || TITLE_PATHS.includes(finding.path ?? '');
const isCoverFinding = (finding: Finding): boolean =>
  COVER_CODES.includes(finding.code) || COVER_PATHS.includes(finding.path ?? '');

/**
 * "Before review" beside the text (spec section 6): the automatic checks the API runs at Send for
 * review, read again after every save, so a writer sees them while writing. The two basics (title
 * and excerpt, cover with alt text) show as done when nothing is found about them; every finding
 * is a line that moves to the place it names. Under it, the word count and reading time.
 */
export function BeforeReview({
  checks,
  dirty,
  words,
  minutes,
  onGo,
}: {
  readonly checks: LiveChecks | null;
  /** The screen holds text that is not saved yet: the list follows the saved text. */
  readonly dirty: boolean;
  readonly words: number;
  readonly minutes: number;
  /** Moves to the field or block a finding names. */
  readonly onGo: (path: string) => void;
}) {
  const t = useTranslations('blog.editor.before');
  const tc = useTranslations('blog.editor.checks');
  const nameOf = (finding: Finding) =>
    tc.has(`code.${finding.code}`) ? tc(`code.${finding.code}`) : finding.code;

  const findings = checks?.state === 'ready' ? checks.findings : [];
  const done =
    checks?.state === 'ready'
      ? [
          ...(findings.some(isTitleFinding) ? [] : [t('title-excerpt')]),
          ...(findings.some(isCoverFinding) ? [] : [t('cover')]),
        ]
      : [];
  return (
    <section aria-labelledby="before-review-title" className="flex flex-col gap-2">
      <h3 id="before-review-title" className="text-sm font-medium">
        {t('title')}
      </h3>
      {checks === null ? null : checks.state === 'loading' ? (
        <p className="m-0 text-sm text-fg-muted">{t('loading')}</p>
      ) : checks.state === 'failed' ? (
        <p className="m-0 text-sm text-fg-muted">{t('failed')}</p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">
          {done.map((item) => (
            <li key={item} className="flex gap-2">
              <span aria-hidden="true" className="text-success-fg">
                ✓
              </span>
              <span>{t('done', { item })}</span>
            </li>
          ))}
          {findings.map((finding, index) => {
            const label =
              finding.severity === 'notice'
                ? t('note', { item: nameOf(finding) })
                : t('attention', { item: nameOf(finding) });
            return (
              <li key={`${finding.code}-${finding.path ?? ''}-${index}`} className="flex gap-2">
                <span
                  aria-hidden="true"
                  className={
                    finding.severity === 'error' ? 'text-critical-fg' : 'text-attention-fg'
                  }
                >
                  {finding.severity === 'notice' ? 'i' : '!'}
                </span>
                {finding.path === null ? (
                  <span>{label}</span>
                ) : (
                  <button
                    type="button"
                    className="min-h-11 text-start underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-focus md:min-h-0"
                    onClick={() => onGo(finding.path!)}
                  >
                    {label}
                    <span className="sr-only">{`, ${t('go')}`}</span>
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {dirty && checks !== null ? (
        <p className="m-0 text-xs text-fg-muted">{t('unsaved')}</p>
      ) : null}
      <p className="m-0 text-sm text-fg-muted">{t('words', { words, minutes })}</p>
    </section>
  );
}
