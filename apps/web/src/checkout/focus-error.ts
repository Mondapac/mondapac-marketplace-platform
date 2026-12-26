// After a Pay press that cannot go on, the thing to fix is scrolled into view and focused.

/**
 * Brings a field into view above the sticky Pay bar and gives it the focus. The scroll is instant
 * for a buyer who asked for reduced motion; the focus never scrolls a second time.
 */
export function revealField(field: HTMLElement): void {
  const calm =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  field.scrollIntoView?.({ block: 'center', behavior: calm ? 'auto' : 'smooth' });
  field.focus({ preventScroll: true });
}
