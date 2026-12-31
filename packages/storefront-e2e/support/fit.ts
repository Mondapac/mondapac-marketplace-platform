import type { Locator } from '@playwright/test';

/**
 * The parts of `card` that reach past its inner edge, on either side, as "tag.class +px". A row that
 * is wider than its card is cut off at the edge of the window: the page itself does not scroll.
 */
export function partsPastTheEdge(card: Locator): Promise<string[]> {
  return card.evaluate((box) => {
    const edge = box.getBoundingClientRect();
    const style = getComputedStyle(box);
    const left = edge.left + parseFloat(style.paddingLeft);
    const right = edge.right - parseFloat(style.paddingRight);
    return [...box.querySelectorAll('*')].flatMap((part) => {
      const { left: from, right: to, width } = part.getBoundingClientRect();
      const past = Math.max(to - right, left - from);
      // One pixel is rounding, and nothing narrower than two is drawn (screen reader texts).
      return width < 2 || past <= 1
        ? []
        : [`${part.tagName.toLowerCase()}.${part.getAttribute('class')} +${Math.round(past)}px`];
    });
  });
}
