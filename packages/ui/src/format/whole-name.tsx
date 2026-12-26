import type { ReactNode } from 'react';

const RTL_LETTER = /[\p{Script=Arabic}\p{Script=Hebrew}]/u;

/**
 * A title or a label that may be a name in Latin letters ("1 kg"), kept in its own order on a
 * right-to-left page. Words of a right-to-left language stay as they are, also when they begin with
 * a Latin word ("SEO و …"): alone in a `<bdi>` that first word would turn the sentence round.
 */
export const wholeName = (text: ReactNode): ReactNode =>
  typeof text === 'string' && !RTL_LETTER.test(text) ? <bdi>{text}</bdi> : text;
