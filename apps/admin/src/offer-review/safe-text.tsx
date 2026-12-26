'use client';

import { useTranslations } from 'next-intl';
import { splitInvisible } from './text-diff.ts';

/**
 * Text a seller wrote, shown to a reviewer: in the order of its own first letter and isolated from
 * the text around it (`<bdi>`, so a direction mark inside it cannot reorder what comes before or
 * after), with each invisible character drawn as its code point, so a hidden character is seen and
 * not trusted.
 */
export function SafeText({ text }: { readonly text: string }) {
  const t = useTranslations('offer-review.diff');
  return (
    <bdi>
      {splitInvisible(text).map((run, index) =>
        run.hidden ? (
          <span
            key={index}
            aria-label={t('hidden-char', { code: run.text })}
            role="img"
            dir="ltr"
            className="mx-0.5 rounded-sm border border-attention-border bg-attention-bg px-1 font-mono text-xs text-attention-fg [unicode-bidi:isolate]"
          >
            {run.text}
          </span>
        ) : (
          <span key={index}>{run.text}</span>
        ),
      )}
    </bdi>
  );
}
