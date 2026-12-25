'use client';

import { useTranslations } from 'next-intl';
import { orderedDocuments } from './documents-card.tsx';
import type { CertificateDocument } from './types.ts';
import { mediaLabel } from './upload.ts';

/** The stored files as short lines: "Page 1 · PDF · 2 pages", or "File 1" for other files. */
export function DocumentList({
  documents,
  named,
}: {
  readonly documents: readonly CertificateDocument[];
  readonly named: 'page' | 'file';
}) {
  const t = useTranslations();
  return (
    <ul className="flex flex-col gap-1">
      {orderedDocuments(documents).map((document, index) => (
        <li key={document.documentId}>
          {[
            t(named === 'page' ? 'certification.upload.page' : 'certification.upload.file', {
              number: index + 1,
            }),
            mediaLabel(document.mediaType),
            document.pageCount === null
              ? null
              : t('certification.upload.pages', { count: document.pageCount }),
          ]
            .filter((part): part is string => part !== null)
            .join(' · ')}
        </li>
      ))}
    </ul>
  );
}
