import { isWhen } from '../activity-log/address.ts';
import { addressFormat } from '../activity-log/list-address.ts';
import {
  CHECK_COPIES,
  CHECK_KINDS,
  CHECK_RESULTS,
  CHECK_VIEWS,
  FINDING_SEVERITIES,
  FINDING_TYPES,
  STARTED_BY,
} from './types.ts';

const oneOf = (values: readonly string[]) => (value: string) => values.includes(value);

/** The URL of the Integrity page; `?check=<id>` opens one check beside the list. */
export const INTEGRITY_ADDRESS = addressFormat({
  views: CHECK_VIEWS,
  entry: 'check',
  filters: [
    ['when', isWhen],
    ['kind', oneOf(CHECK_KINDS)],
    ['result', oneOf(CHECK_RESULTS)],
    ['startedBy', oneOf(STARTED_BY)],
    ['copy', oneOf(CHECK_COPIES)],
    ['finding', oneOf(FINDING_TYPES)],
    ['severity', oneOf(FINDING_SEVERITIES)],
  ],
});

const UUID_OR_NUMBER = /^(?:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|[1-9]\d{0,17})$/i;
/** A whole ID of a check or a record, or the number of a record in the chain ("48,213"). */
export const isSearch = (text: string): boolean =>
  UUID_OR_NUMBER.test(text.trim().replace(/^#/, '').replace(/,/g, ''));
