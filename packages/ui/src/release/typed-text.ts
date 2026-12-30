import { hasUnsavedChanges } from '../settings/unsaved-changes-guard.tsx';

// Which fields of this page the reader changed. A search box and a password do not count: losing them
// loses no work.
const NOT_WORK = new Set(['search', 'password', 'hidden', 'submit', 'button']);
// Their `value` differs from `defaultValue` also when nobody touched them.
const NO_TEXT = new Set(['checkbox', 'radio', 'color', 'range']);
const edited = new Set<Element>();

function note(field: EventTarget | null): void {
  if (!(field instanceof HTMLElement)) return;
  if (field instanceof HTMLInputElement && NOT_WORK.has(field.type)) return;
  edited.add(field);
}

function onInput(event: Event): void {
  note(event.target);
}

/** Starts noting changed fields; returns the way to stop. */
export function noteTypedText(): () => void {
  // Typed while the page's script was still loading.
  const fields = document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
    'input, textarea',
  );
  for (const field of fields)
    if (!NO_TEXT.has(field.type) && field.value !== field.defaultValue) note(field);
  document.addEventListener('input', onInput, true);
  return () => {
    document.removeEventListener('input', onInput, true);
    edited.clear();
  };
}

function holdsText(field: Element): boolean {
  const isText = field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement;
  return !isText || field.value !== '';
}

/**
 * Whether a full page load now could lose something: a form says it has unsaved changes, or a field the
 * reader changed is still on the page with something in it (also one already saved: better to ask).
 */
export function hasTypedText(): boolean {
  for (const field of edited) if (!field.isConnected) edited.delete(field);
  return hasUnsavedChanges() || [...edited].some(holdsText);
}
