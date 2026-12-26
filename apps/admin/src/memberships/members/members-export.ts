'use client';

import { saveFile, type ExportFormat } from '@mondapac/ui';
import type { ApiFailure } from '../../api/client.ts';
import { csvRecords, safeFileName } from '../../sales/sales-export.tsx';
import type { StepUpProof } from '../../step-up/step-up.tsx';
import { MEMBERS_EXPORT_API_PATH, selectorOf, type OptionalColumn, type Query } from './types.ts';

const TYPES: Readonly<Record<ExportFormat, string>> = {
  csv: 'text/csv',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};
/** What the file adds to the shown columns: how to reach the member, and who is paused. */
const ALWAYS = ['email', 'paused', 'member-id'] as const;

export type ExportProblem =
  'too-large' | 'too-broad' | 'enrol' | 'denied' | 'cancelled' | 'unavailable';
export class MembersExportFailure extends Error {
  constructor(
    readonly problem: ExportProblem,
    readonly values: Record<string, number> = {},
  ) {
    super(problem);
  }
}

/** The ticked rows, or every row the view, the search and the filters match, in the list's order. */
export const exportBody = (input: {
  readonly format: ExportFormat;
  readonly columns: readonly OptionalColumn[];
  readonly query: Query;
  readonly rowIds: readonly string[] | null;
}) => ({
  format: input.format,
  columns: [...input.columns, ...ALWAYS].join(','),
  ...(input.rowIds === null ? selectorOf(input.query) : { rowIds: input.rowIds }),
});

function problemOf({ status, code, details }: ApiFailure): MembersExportFailure {
  if (code === 'batch.too-large')
    return new MembersExportFailure('too-large', {
      max: details?.max ?? 0,
      total: details?.total ?? 0,
    });
  if (code === 'second-factor.enrolment-required') return new MembersExportFailure('enrol');
  if (details?.fields?.some((field) => field.code === 'too-broad') === true)
    return new MembersExportFailure('too-broad');
  return new MembersExportFailure(status === 401 || status === 403 ? 'denied' : 'unavailable');
}

async function failureOf(response: Response): Promise<ApiFailure> {
  const body = (await response.json().catch((): unknown => null)) as Partial<ApiFailure> | null;
  return {
    status: response.status,
    code: typeof body?.code === 'string' ? body.code : 'unknown',
    ...(body?.details === undefined ? {} : { details: body.details }),
  };
}

/** A list's own export route and the name of its file when the API gives none. */
export interface ExportTarget {
  readonly path: string;
  readonly fileName: string;
}
const MEMBERS: ExportTarget = { path: MEMBERS_EXPORT_API_PATH, fileName: 'club-members' };

/**
 * Asks for the file (with a fresh two-step code when the API wants one) and hands it to the browser.
 * Resolves to its rows, or null when the format does not say.
 */
export async function downloadMembers(
  body: { readonly format: ExportFormat },
  csrfToken: string,
  prove: StepUpProof,
  target: ExportTarget = MEMBERS,
): Promise<number | null> {
  const send = () =>
    fetch(`/api/${target.path}`, {
      method: 'POST',
      headers: {
        accept: `${TYPES[body.format]}, application/json`,
        'content-type': 'application/json',
        'x-csrf-token': csrfToken,
      },
      body: JSON.stringify(body),
      credentials: 'same-origin',
      cache: 'no-store',
    });
  try {
    let response = await send();
    if (!response.ok) {
      const failure = await failureOf(response);
      const proof = await prove(failure, csrfToken);
      if (proof === 'cancelled')
        throw new MembersExportFailure(
          failure.code === 'second-factor.enrolment-required' ? 'enrol' : 'cancelled',
        );
      if (proof === 'not-asked') throw problemOf(failure);
      response = await send();
      if (!response.ok) throw problemOf(await failureOf(response));
    }
    // An answer that is not the file asked for (a proxy's error page) is not saved.
    const type = (response.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase();
    if (type !== TYPES[body.format]) throw new MembersExportFailure('unavailable');
    const named = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1];
    const name = safeFileName(named ?? '') || `${target.fileName}.${body.format}`;
    const bytes = await response.arrayBuffer();
    saveFile(new Blob([bytes], { type: response.headers.get('content-type') ?? type }), name);
    return body.format === 'csv' ? csvRecords(new TextDecoder().decode(bytes)) : null;
  } catch (error) {
    throw error instanceof MembersExportFailure ? error : new MembersExportFailure('unavailable');
  }
}
