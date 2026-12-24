import { emptyForm, newRow, type PopupFormState } from './popup-form.ts';
import type { PopupFormat } from './popup-types.ts';

/**
 * The starting points of a new popup (popup upgrade PR 3.1). A template only fills the form, and
 * every field can be changed after. None holds an amount, a date or a condition: those come from
 * the linked offer.
 */
export const POPUP_TEMPLATES = [
  'welcome',
  'campaign',
  'category',
  'delivery',
  'announcement',
  'picture',
  'blank',
] as const;
export type PopupTemplate = (typeof POPUP_TEMPLATES)[number];

/** A designed picture fills a popup window; a top bar has no room for one. */
export const templateFits = (template: PopupTemplate, format: PopupFormat): boolean =>
  template !== 'picture' || format === 'modal';

/** The words buyers read that a template starts with; an absent one is left for the admin. */
export type TemplateWords = Partial<
  Pick<PopupFormState, 'eyebrow' | 'headline' | 'body' | 'ctaLabel'>
>;

function fieldsOf(template: PopupTemplate): Partial<PopupFormState> {
  switch (template) {
    case 'welcome':
      return {
        offer: { kind: 'first-order' },
        ctaPath: '/',
        pages: [newRow('home'), newRow('category')],
      };
    case 'campaign':
      return { offer: { kind: 'promotion', id: '' } };
    case 'category':
      // The category itself is still to be chosen: the form asks for it before it saves.
      return {
        trigger: 'scroll',
        pages: [{ ...newRow('category'), includeSubcategories: true }],
      };
    case 'delivery':
      return { ctaPath: '/help/delivery', pages: [newRow('all')] };
    case 'announcement':
      return { ctaPath: '/', pages: [newRow('all')] };
    case 'picture':
      return { layout: 'picture' };
    case 'blank':
      return {};
  }
}

/** The form a new popup starts with. A top bar has no small line and no text, so they stay empty. */
export function startForm(
  format: PopupFormat,
  template: PopupTemplate,
  words: TemplateWords,
  now: Date,
  zone: string,
): PopupFormState {
  return {
    ...emptyForm(now, zone),
    ...fieldsOf(template),
    ...words,
    ...(format === 'top-bar' ? { eyebrow: '', body: '' } : {}),
    format,
  };
}
