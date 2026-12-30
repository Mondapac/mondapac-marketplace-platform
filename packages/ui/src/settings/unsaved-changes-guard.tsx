'use client';

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '../form/button.tsx';
import { Dialog } from '../overlay/dialog.tsx';

/** What the leave message tells the reader: how many changes are unsaved and on which page. */
export interface LeaveInfo {
  readonly count: number;
  readonly page: string;
}

export interface LeaveLabels {
  readonly title: string;
  /** "You have 2 unsaved changes on Delivery rules. If you leave now, they are lost." */
  readonly message: string | ((info: LeaveInfo) => string);
  /** Closes the dialog and keeps the page (the secondary button, focused). */
  readonly stay: string;
  readonly leave: string;
  /** The leave button is the red filled one (a form whose edits are lost for good). */
  readonly destructive?: boolean;
}

export interface ClickInfo {
  readonly button: number;
  readonly modified: boolean;
  readonly href: string;
  readonly target: string;
  readonly download: boolean;
}

/**
 * True when a click on a link leaves the page inside the app: a plain left click, same origin,
 * another path or query, same window. External links, new tabs, downloads and a jump to an
 * anchor on this page are left alone (the browser's own prompt covers a full unload).
 */
export function leavesPage(click: ClickInfo, here: URL): boolean {
  if (click.button !== 0 || click.modified || click.download) return false;
  if (click.target !== '' && click.target !== '_self') return false;
  let to: URL;
  try {
    to = new URL(click.href, here);
  } catch {
    return false;
  }
  if (to.origin !== here.origin) return false;
  return to.pathname !== here.pathname || to.search !== here.search;
}

/**
 * Warns before a page with unsaved changes is left. While `dirty`: the browser's own prompt on a
 * reload, close or typed address, and, for a click on an in-app link, a "Leave without saving?"
 * dialog (Stay, which has focus, or Leave). Render the returned `dialog` once in the page. Leaving by the browser's
 * back button is covered by the browser prompt only.
 */
/**
 * Set while one guard's confirmed Leave runs, and kept once confirmed: a page with two forms has
 * two guards, and the seller confirms leaving once, not once per form.
 */
const shared = { bypass: false, confirmed: false };

/** How many forms on the page have unsaved changes now. */
let dirtyForms = 0;

/** Whether a form on this page has unsaved changes. */
export const hasUnsavedChanges = (): boolean => dirtyForms > 0;

export function useUnsavedChangesGuard(
  dirty: boolean,
  labels: LeaveLabels,
  info: LeaveInfo = { count: 0, page: '' },
): { readonly dialog: ReactNode; readonly confirm: (run: () => void) => void } {
  const [target, setTarget] = useState<HTMLAnchorElement | null>(null);
  // A page's own action that would lose the edits (another tab, a menu item): it waits here for
  // the answer to the same dialog.
  const [action, setAction] = useState<(() => void) | null>(null);
  const open = target !== null || action !== null;
  // Set while the confirmed click runs, so the guard lets it through; and, once confirmed, so the
  // browser does not ask a second time when the page unloads.
  const bypass = useRef(false);
  const confirmed = useRef(false);
  // Stay is the safe choice, so it takes focus (it is the first button; Leave is the primary one at the end).
  const stay = useRef<HTMLButtonElement>(null);

  // A layout effect, not a passive one: the guard must follow `dirty` in the same commit. With a
  // passive effect the old listeners outlive the commit that made the page clean (a save), so a
  // check right after the "Saved." toast could still see the guard.
  useLayoutEffect(() => {
    if (!dirty) return;
    dirtyForms += 1;
    confirmed.current = false;
    shared.confirmed = false;
    const onUnload = (event: BeforeUnloadEvent) => {
      if (confirmed.current || shared.confirmed) return;
      event.preventDefault();
      event.returnValue = '';
    };
    const onClick = (event: MouseEvent) => {
      if (bypass.current || shared.bypass || !(event.target instanceof Element)) return;
      const anchor = event.target.closest('a[href]');
      if (!(anchor instanceof HTMLAnchorElement)) return;
      const info: ClickInfo = {
        button: event.button,
        modified: event.metaKey || event.ctrlKey || event.shiftKey || event.altKey,
        href: anchor.href,
        target: anchor.target,
        download: anchor.hasAttribute('download'),
      };
      if (!leavesPage(info, new URL(window.location.href))) return;
      // Capture phase: the router's own handler never sees this click.
      event.preventDefault();
      // Immediate: a second guard on the same page (a second form) does not open its own dialog.
      event.stopImmediatePropagation();
      setTarget(anchor);
    };
    window.addEventListener('beforeunload', onUnload);
    document.addEventListener('click', onClick, true);
    return () => {
      dirtyForms -= 1;
      window.removeEventListener('beforeunload', onUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, [dirty]);

  function close() {
    setTarget(null);
    setAction(null);
  }

  /**
   * Runs `run` at once when nothing is unsaved; otherwise asks "Leave without saving?" first and
   * runs it only on Leave. For a page's own moves that a link click cannot see: a tab, a tree
   * row, a menu item.
   */
  function confirm(run: () => void): void {
    if (!dirty) {
      run();
      return;
    }
    setAction(() => run);
  }

  function leave() {
    const anchor = target;
    const run = action;
    close();
    if (run !== null) {
      run();
      return;
    }
    if (anchor === null) return;
    confirmed.current = true;
    shared.confirmed = true;
    bypass.current = true;
    shared.bypass = true;
    try {
      anchor.click();
    } finally {
      bypass.current = false;
      shared.bypass = false;
    }
  }

  const dialog = (
    <Dialog
      open={open}
      title={labels.title}
      onClose={close}
      initialFocus={stay}
      actions={
        <>
          <Button ref={stay} variant="secondary" onClick={close}>
            {labels.stay}
          </Button>
          <Button
            variant={labels.destructive === true ? 'destructive-solid' : 'primary'}
            onClick={leave}
          >
            {labels.leave}
          </Button>
        </>
      }
    >
      {typeof labels.message === 'function' ? labels.message(info) : labels.message}
    </Dialog>
  );
  return { dialog, confirm };
}
