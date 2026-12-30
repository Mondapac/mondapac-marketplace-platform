import type { Page } from '@playwright/test';

/**
 * The boxes around the menu's list, up to the column that holds it, that have more height inside
 * than they show. Only the list itself may scroll: any box named here is a second scrollbar beside
 * it, or a menu that stretches the page.
 */
export function boxesTheMenuStretches(page: Page): Promise<{ list: number; around: string[] }> {
  return page.evaluate(() => {
    const list = document.querySelector('aside .mp-scroll-fade');
    if (list === null) throw new Error('the menu list is not on the page');
    const around: string[] = [];
    for (let box = list.parentElement; box !== null; box = box.parentElement) {
      const extra = box.scrollHeight - box.clientHeight;
      if (extra > 0) around.push(`${box.tagName.toLowerCase()}.${box.className}: ${extra}px`);
      if (box.tagName === 'ASIDE') break;
    }
    return { list: list.scrollHeight - list.clientHeight, around };
  });
}
