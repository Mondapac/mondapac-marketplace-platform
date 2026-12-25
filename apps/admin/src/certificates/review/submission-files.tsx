import { useTranslations } from 'next-intl';
import { FileDownload } from '../file-download.tsx';
import { API_CERTIFICATES, type ReviewDocument } from './types.ts';

/** A file with its place among all files of the submission, so no two share a number. */
export interface NumberedFile {
  readonly n: number;
  readonly file: ReviewDocument;
}

export const numberFiles = (documents: readonly ReviewDocument[]): readonly NumberedFile[] =>
  documents.map((file, index) => ({ n: index + 1, file }));

/** Files of the submission, each with its download when the API names it. */
export function SubmissionFiles({
  certificateId,
  files,
}: {
  readonly certificateId: string;
  readonly files: readonly NumberedFile[];
}) {
  const t = useTranslations('certificates.review.documents');
  return (
    <ul className="flex flex-col gap-1">
      {files.map(({ n, file }) => (
        <li key={n} className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span>
            {t('file', {
              n,
              type: file.mediaType === 'application/pdf' ? 'PDF' : (file.mediaType ?? '?'),
              pages: file.pageCount ?? 0,
              size: ((file.byteSize ?? 0) / (1024 * 1024)).toFixed(1),
            })}
          </span>
          {file.documentId === undefined ? null : (
            <FileDownload
              path={`${API_CERTIFICATES}/${certificateId}/documents/${file.documentId}`}
              n={n}
            />
          )}
        </li>
      ))}
    </ul>
  );
}
