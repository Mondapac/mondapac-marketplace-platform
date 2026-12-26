import { isRecord, unknownFields, type FieldProblem } from './my-file.body';

// The shape checks of the reviewer's decision routes (sellers design 6.2, 8.3): a closed set of
// fields and their JSON types only. The ids are parsed and the reason's length is bounded by the
// use case; a value is never echoed.

/**
 * The body of `POST …/review/approve`: revision N, from business activities v2 phase 5 the ticked
 * review checklist items (an array; its ids are judged by the use case), and the activities the
 * seller asked for when the approval assigns them (an object the use case reads).
 */
export function parseApproveBody(body: unknown):
  | {
      readonly revisionId: string;
      readonly checklistItemIds?: readonly unknown[];
      readonly requestedActivities?: Readonly<Record<string, unknown>>;
    }
  | readonly FieldProblem[] {
  if (!isRecord(body)) return [{ path: '', code: 'type' }];
  const problems = unknownFields(body, ['revisionId', 'checklistItemIds', 'requestedActivities']);
  const revisionId = requiredString(body, 'revisionId', problems);
  const ticked = Object.hasOwn(body, 'checklistItemIds') ? body['checklistItemIds'] : undefined;
  if (ticked !== undefined && !Array.isArray(ticked)) {
    problems.push({ path: 'checklistItemIds', code: 'type' });
  }
  const requested = Object.hasOwn(body, 'requestedActivities')
    ? body['requestedActivities']
    : undefined;
  if (requested !== undefined && !isRecord(requested)) {
    problems.push({ path: 'requestedActivities', code: 'type' });
  }
  if (problems.length > 0) return problems;
  return {
    revisionId: revisionId!,
    ...(Array.isArray(ticked) ? { checklistItemIds: ticked as readonly unknown[] } : {}),
    ...(isRecord(requested) ? { requestedActivities: requested } : {}),
  };
}

/** The body of `POST …/review/reject`: revision N and the reason. */
export function parseRejectBody(
  body: unknown,
): { readonly revisionId: string; readonly reason: string } | readonly FieldProblem[] {
  if (!isRecord(body)) return [{ path: '', code: 'type' }];
  const problems = unknownFields(body, ['revisionId', 'reason']);
  const revisionId = requiredString(body, 'revisionId', problems);
  const reason = requiredString(body, 'reason', problems);
  return problems.length > 0 ? problems : { revisionId: revisionId!, reason: reason! };
}

/**
 * The body of `POST …/review/request-changes`: revision N and the marks, an array that the use case
 * reads (a closed shape).
 */
export function parseRequestChangesBody(
  body: unknown,
): { readonly revisionId: string; readonly changes: readonly unknown[] } | readonly FieldProblem[] {
  if (!isRecord(body)) return [{ path: '', code: 'type' }];
  const problems = unknownFields(body, ['revisionId', 'changes']);
  const revisionId = requiredString(body, 'revisionId', problems);
  const changes = Object.hasOwn(body, 'changes') ? body['changes'] : undefined;
  if (changes === undefined) problems.push({ path: 'changes', code: 'required' });
  else if (!Array.isArray(changes)) problems.push({ path: 'changes', code: 'type' });
  return problems.length > 0
    ? problems
    : { revisionId: revisionId!, changes: changes as readonly unknown[] };
}

/** The body of `PUT …/review/manual-register-check`: revision N and what the register showed. */
export function parseManualCheckBody(
  body: unknown,
): { readonly revisionId: string; readonly observedOutcome: string } | readonly FieldProblem[] {
  if (!isRecord(body)) return [{ path: '', code: 'type' }];
  const problems = unknownFields(body, ['revisionId', 'observedOutcome']);
  const revisionId = requiredString(body, 'revisionId', problems);
  const observedOutcome = requiredString(body, 'observedOutcome', problems);
  return problems.length > 0
    ? problems
    : { revisionId: revisionId!, observedOutcome: observedOutcome! };
}

function requiredString(
  record: Record<string, unknown>,
  key: string,
  problems: FieldProblem[],
): string | undefined {
  const value = Object.hasOwn(record, key) ? record[key] : undefined;
  if (value === undefined) problems.push({ path: key, code: 'required' });
  else if (typeof value !== 'string') problems.push({ path: key, code: 'type' });
  else return value;
  return undefined;
}
