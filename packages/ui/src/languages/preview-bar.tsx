import { Icon } from '../icon/icon.tsx';
import { platformLanguage } from './index.ts';

export interface LanguagePreviewBarProps {
  /** The code of the language being looked at. */
  readonly language: string;
  /** In English whatever the page is in: the bar must not be made of the texts being looked at. */
  readonly labels: {
    /** Says that this is a preview, for example "Preview of a language". */
    readonly title: string;
    readonly note: string;
    readonly exit: string;
  };
  /** Where Exit posts: the panel's own route, so it works without a script. */
  readonly exitAction: string;
}

/** The strip above a panel shown in a language that is being previewed by staff. */
export function LanguagePreviewBar({ language, labels, exitAction }: LanguagePreviewBarProps) {
  const known = platformLanguage(language);
  return (
    <section
      aria-label={labels.title.replace(/:$/u, '')}
      lang="en"
      dir="ltr"
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-attention-border bg-attention-bg px-4 py-2 text-sm text-attention-fg print:hidden"
    >
      <p className="flex min-w-0 items-start gap-2">
        <Icon name="info" className="mt-0.5 shrink-0" />
        <span>
          <strong className="font-semibold">{labels.title}</strong>{' '}
          <bdi lang={known?.htmlLang}>{known?.nativeName ?? language}</bdi>. {labels.note}
        </span>
      </p>
      <form method="post" action={exitAction}>
        <button
          type="submit"
          className="inline-flex h-(--mp-size-control-sm) items-center rounded-md border border-line-control bg-surface px-3 text-sm font-medium text-fg hover:bg-muted focus-visible:outline-2 focus-visible:outline-focus"
        >
          {labels.exit}
        </button>
      </form>
    </section>
  );
}
