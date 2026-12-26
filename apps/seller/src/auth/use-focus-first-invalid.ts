'use client';

import { useEffect, type RefObject } from 'react';

/**
 * After a failed submit, moves focus to the first invalid field; its error text is read through
 * `aria-describedby` (identity ux 3.0 rule 3, section 6). A problem of the form alone goes to its
 * message, also when a field still shows an older problem of its own.
 */
export function useFocusFirstInvalid(
  form: RefObject<HTMLFormElement | null>,
  errors: Readonly<Record<string, string>>,
): void {
  useEffect(() => {
    if (Object.keys(errors).length === 0) return;
    const root = form.current;
    const field = root?.querySelector<HTMLElement>('[aria-invalid="true"]');
    const message = root?.querySelector<HTMLElement>('[data-form-problem]');
    const formOnly = Object.keys(errors).every((key) => key === '#form');
    (formOnly ? (message ?? field) : (field ?? message))?.focus();
  }, [form, errors]);
}
