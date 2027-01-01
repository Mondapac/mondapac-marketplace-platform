'use client';

import { BackLink, Button, PageHeader } from '@mondapac/ui';
import { useEffect, useLayoutEffect } from 'react';

/**
 * Opens the browser's print dialog. With a file name, the page title is that name while the dialog
 * is open, so "Save as PDF" offers it (browsers name the PDF after the title); the title comes back
 * when the dialog closes.
 */
function printAs(fileName: string | null): void {
  const title = window.document.title;
  if (fileName !== null) {
    window.document.title = fileName;
    window.addEventListener(
      'afterprint',
      () => {
        window.document.title = title;
      },
      { once: true },
    );
  }
  window.print();
}

/**
 * The one top row of a printable document: back to the order, Print, and Download PDF (the
 * browser's own print to PDF, nothing is made on the server). Opened with `?print=1` (the order
 * page's Download PDF), the print dialog opens once the page is shown.
 */
export function DocumentActions({
  backHref,
  backLabel,
  printLabel,
  pdfLabel,
  fileName,
  title,
}: {
  readonly backHref: string;
  readonly backLabel: string;
  readonly printLabel: string;
  readonly pdfLabel: string;
  /** The PDF's file name without the extension (`order-confirmation-MP-7K3D-9QXA`). */
  readonly fileName: string;
  /** The page's own title, when the document does not carry it: it takes the buttons beside it. */
  readonly title?: string;
}) {
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get('print') !== '1') return;
    // Once only: a reload or Back does not open the dialog again.
    url.searchParams.delete('print');
    window.history.replaceState(window.history.state, '', url);
    printAs(fileName);
  }, [fileName]);
  // A layout effect: the page listens from the moment it is on the screen, not a moment later.
  useLayoutEffect(() => {
    // Paper is white and browsers leave backgrounds out: the dark theme's light text could not be
    // read, so the page prints in the light theme and comes back after.
    const root = window.document.documentElement;
    let theme: string | null = null;
    const before = () => {
      theme ??= root.getAttribute('data-theme');
      root.setAttribute('data-theme', 'light');
    };
    const after = () => {
      if (theme !== null) root.setAttribute('data-theme', theme);
      theme = null;
    };
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
      after();
    };
  }, []);
  const buttons = (
    <>
      <Button variant="secondary" onClick={() => printAs(null)}>
        {printLabel}
      </Button>
      <Button variant="secondary" onClick={() => printAs(fileName)}>
        {pdfLabel}
      </Button>
    </>
  );
  const back = <BackLink href={backHref} label={backLabel} />;
  if (title !== undefined) {
    return (
      <div className="flex flex-col gap-3 print:hidden">
        {back}
        <PageHeader title={title} actions={buttons} />
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-3 print:hidden">
      {back}
      <div className="ms-auto flex flex-wrap gap-2">{buttons}</div>
    </div>
  );
}
