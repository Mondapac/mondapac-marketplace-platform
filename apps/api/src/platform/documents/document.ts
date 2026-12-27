// What evidence papers are to every module that keeps them (ADR-0073 decision 10.4).

export type DocumentType = 'application/pdf' | 'image/jpeg';

/** Why a file was not accepted: codes only. */
export type DocumentRefusal = {
  readonly code:
    | 'file.unsupported-type'
    | 'file.too-large'
    | 'file.too-many-pixels'
    | 'file.unreadable'
    | 'file.password-protected'
    | 'file.busy'
    | 'file.infected'
    | 'file.scan-unavailable';
};

export interface InspectedDocument {
  readonly mediaType: DocumentType;
  readonly bytes: Buffer;
}

/** The largest upload: 5 MiB. */
export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;
