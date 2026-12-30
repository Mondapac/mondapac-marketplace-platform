import { hasUnsavedChanges } from '../settings/unsaved-changes-guard.tsx';

// Which fields of this page the reader changed. A search box and a password do not count: losing them
// loses no work.
const NOT_WORK = new Set(['search', 'password', 'hidden', 'submit', 'button']);
const edited = new Set<Element>();

function onInput(event: Event): void {
  const field = event.target;
  if (!(field instanceof HTMLElement)) return;
  if (field instanceof HTMLInputElement && NOT_WORK.has(field.type)) return;
  edited.add(field);
}

/** Starts noting changed fields; returns the way to stop. */
export function noteTypedText(): () => void {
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
