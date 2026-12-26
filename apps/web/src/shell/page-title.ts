/** Puts the keyboard on the title of the page, once a window over it is gone. */
export function focusPageTitle(): void {
  const title =
    document.querySelector<HTMLElement>('#main h1') ?? document.querySelector<HTMLElement>('#main');
  if (title === null) return;
  if (!title.hasAttribute('tabindex')) title.tabIndex = -1;
  title.focus({ preventScroll: true });
}
