'use client';

import { createContext, useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * Where the shell shows an alert strip: the full-width row under the top bar, which stays in view
 * with it. Null until the shell is on screen; undefined outside a shell.
 */
export const ShellAlertsContext = createContext<HTMLElement | null | undefined>(undefined);

/**
 * Shows its content in the shell's alert row from anywhere inside the shell (the bell in the top
 * bar owns the sound warnings). Outside a shell the content stays where it is.
 */
export function ShellAlert({ children }: { readonly children: ReactNode }) {
  const row = useContext(ShellAlertsContext);
  if (row === undefined) return children;
  return row === null ? null : createPortal(children, row);
}
