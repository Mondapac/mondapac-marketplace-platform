'use client';

import { useEffect, type RefObject } from 'react';

const GAP = 12;

/** Scrolls the sheet so the field being typed in and the button that sends it are both in sight. */
function reveal(box: HTMLElement): void {
  const field = document.activeElement;
  if (!(field instanceof HTMLInputElement) || !box.contains(field)) return;
  const room = box.getBoundingClientRect();
  const send = field.form?.querySelector('[type="submit"]') ?? field;
  const under = send.getBoundingClientRect().bottom + GAP - room.bottom;
  if (under > 0) box.scrollTop += under;
  // Where both do not fit, the field wins.
  const over = (field.closest('.ac-fld') ?? field).getBoundingClientRect().top - GAP - room.top;
  if (over < 0) box.scrollTop += over;
}

/**
 * Keeps a window with fields inside the part of the screen the phone's keyboard leaves free. The
 * keyboard lies over a fixed element without changing its size, so the room is measured
 * (`visualViewport`) and handed to the CSS: `--pu-visible` is its height, `--pu-over` and
 * `--pu-under` what is hidden above and below it. While the page is pinched larger nothing is set:
 * the buyer moves around in it.
 */
export function useVisibleRoom(scrim: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const element = scrim.current;
    const view = window.visualViewport;
    if (element === null || !view) return;
    const box = element.querySelector<HTMLElement>('.pu-scroll');
    const show = () => {
      if (box !== null) reveal(box);
    };
    const fit = () => {
      const { style } = element;
      if (view.scale > 1.01) {
        for (const name of ['--pu-visible', '--pu-over', '--pu-under']) style.removeProperty(name);
        return;
      }
      const under = element.clientHeight - view.height - view.offsetTop;
      style.setProperty('--pu-visible', `${view.height}px`);
      style.setProperty('--pu-over', `${Math.max(0, view.offsetTop)}px`);
      style.setProperty('--pu-under', `${Math.max(0, under)}px`);
      show();
    };
    fit();
    view.addEventListener('resize', fit);
    view.addEventListener('scroll', fit);
    element.addEventListener('focusin', show);
    return () => {
      view.removeEventListener('resize', fit);
      view.removeEventListener('scroll', fit);
      element.removeEventListener('focusin', show);
    };
  }, [scrim]);
}
