'use client';

import { useEffect } from 'react';
import { forgetSupportVisit, SUPPORT_CLOSED_PATH } from './support-visit.ts';

/** On the sign-in page after a session ended: an admin's visit goes to its own last page. */
export function SupportVisitEnded() {
  useEffect(() => {
    if (forgetSupportVisit()) window.location.replace(SUPPORT_CLOSED_PATH);
  }, []);
  return null;
}
