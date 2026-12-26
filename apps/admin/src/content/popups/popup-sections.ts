import type { ArtField, Checked, FormField } from './popup-form.ts';

// The parts of the popup editor in their fixed order (popup upgrade PR 3.1), and how each stands in
// the section list: ticked once nothing in it stops a save, marked with the number of its errors
// after a refused one.

export const FORM_SECTIONS = ['content', 'offer', 'where', 'timing', 'order'] as const;
export type FormSection = (typeof FORM_SECTIONS)[number];
/** Read-only parts of a saved popup, under the form. */
export const RECORD_SECTIONS = ['performance', 'versions'] as const;
export type EditorSection = FormSection | (typeof RECORD_SECTIONS)[number];

/** The id of a section's heading; the section list moves to it. */
export const headingId = (section: EditorSection): string => `popup-${section}`;

type PlainField = Exclude<FormField, ArtField>;
const SECTION_OF: Readonly<Record<PlainField, FormSection>> = {
  internalName: 'content',
  eyebrow: 'content',
  headline: 'content',
  body: 'content',
  benefit1: 'content',
  benefit2: 'content',
  benefit3: 'content',
  ctaLabel: 'content',
  ctaPath: 'content',
  dismissLabel: 'content',
  imageRef: 'content',
  phoneRef: 'content',
  alt: 'content',
  pictureRef: 'content',
  picturePhoneRef: 'content',
  description: 'content',
  linkPath: 'content',
  offer: 'offer',
  holdoutPercent: 'where',
  areas: 'where',
  pages: 'where',
  trigger: 'timing',
  delaySeconds: 'timing',
  pageNumber: 'timing',
  restDays: 'timing',
  maxViews: 'timing',
  startsAt: 'timing',
  endsAt: 'timing',
  priority: 'order',
};

// The pictures of a sign-up form have their fields for each language.
const isArtField = (field: FormField): field is ArtField => field.startsWith('art.');
const sectionOf = (field: FormField): FormSection =>
  isArtField(field) ? 'content' : SECTION_OF[field];

/** How many problems each section holds. */
export function problemCounts({ fields, rows }: Checked): Readonly<Record<FormSection, number>> {
  const counts = { content: 0, offer: 0, where: 0, timing: 0, order: 0 };
  for (const field of Object.keys(fields) as FormField[]) {
    if (fields[field] !== undefined) counts[sectionOf(field)] += 1;
  }
  counts.where += Object.keys(rows).length;
  return counts;
}

export type SectionState =
  | { readonly kind: 'errors'; readonly count: number }
  | { readonly kind: 'complete' }
  | { readonly kind: 'open' };

/** `shown`: the errors the form marks now. `found`: what a save would refuse as the form stands. */
export function sectionStates(
  shown: Checked,
  found: Checked,
): Readonly<Record<FormSection, SectionState>> {
  const marked = problemCounts(shown);
  const missing = problemCounts(found);
  const of = (section: FormSection): SectionState =>
    marked[section] > 0
      ? { kind: 'errors', count: marked[section] }
      : { kind: missing[section] === 0 ? 'complete' : 'open' };
  return {
    content: of('content'),
    offer: of('offer'),
    where: of('where'),
    timing: of('timing'),
    order: of('order'),
  };
}
