import type { CustomerListRow } from '../domain/customer-list';
import type { Standing } from './customer-standing';

// The file of the Customers export: pure text functions, no I/O.

/** The columns of the file, as the page's column picker names them; email is always the first. */
export const CUSTOMER_EXPORT_COLUMNS = [
  'name',
  'status',
  'verified',
  'joined',
  'last-order',
  'orders',
  'spent',
  'currency',
  'refunds',
  'groups',
  'club',
  'credit',
  'points',
  'points-waiting',
] as const;
/** Owned by memberships, wallet and loyalty: in the file only when asked for, and under their keys. */
export const CUSTOMER_EXPORT_STANDING_COLUMNS = [
  'club',
  'credit',
  'points',
  'points-waiting',
] as const;
/** The file of a request that names no columns. */
export const CUSTOMER_EXPORT_DEFAULT_COLUMNS = CUSTOMER_EXPORT_COLUMNS.filter(
  (column) => !(CUSTOMER_EXPORT_STANDING_COLUMNS as readonly string[]).includes(column),
);
export type CustomerExportColumn = (typeof CUSTOMER_EXPORT_COLUMNS)[number];

export const CUSTOMER_EXPORT_HEADERS: Readonly<Record<CustomerExportColumn | 'email', string>> =
  Object.freeze({
    email: 'Email',
    name: 'Name',
    status: 'Status',
    verified: 'Email verified',
    joined: 'Joined',
    'last-order': 'Last order',
    orders: 'Orders',
    spent: 'Spent (minor units)',
    currency: 'Currency',
    refunds: 'Refunds',
    groups: 'Groups',
    club: 'Club level',
    credit: 'Wallet balance (minor units)',
    points: 'Points',
    'points-waiting': 'Waiting points',
  });

/** The plans by name; a paused member keeps its level's name, one in no plan is said to be so. */
function clubCell(standing: Standing, accountId: string): string {
  const { clubs } = standing.of(accountId);
  if (clubs === null) return '';
  if (clubs.length === 0) return 'Not in the club';
  return clubs
    .map(({ plan, paused }) => `${plan?.name ?? 'No level'}${paused ? ' (Paused)' : ''}`)
    .join('; ');
}

/** The header of a column; the wallet's names its currency, which a row without orders does not. */
export const exportHeader = (column: CustomerExportColumn, standing: Standing | null): string =>
  column === 'credit' && standing?.credit.currency != null
    ? `Wallet balance (${standing.credit.currency}, minor units)`
    : CUSTOMER_EXPORT_HEADERS[column];

/** As a number: a balance below zero is no formula to guard against. */
const whole = (points: string): string | number => (points === '' ? '' : Number(points));

/** `standing` is there when a club, credit or points column was asked for. */
export function exportCell(
  column: CustomerExportColumn,
  row: CustomerListRow,
  standing: Standing | null,
): string | number {
  switch (column) {
    case 'name':
      return row.displayName ?? '';
    case 'status':
      return row.status === 'disabled' ? 'Disabled' : 'Active';
    case 'verified':
      return row.emailVerified ? 'Yes' : 'No';
    case 'joined':
      return row.signedUpAt.toString();
    case 'last-order':
      return row.lastOrderAt === null ? '' : row.lastOrderAt.toString();
    case 'orders':
      return String(row.orderCount);
    case 'spent':
      return row.spentMinor.toString();
    case 'currency':
      return row.currency ?? '';
    case 'refunds':
      return String(row.refundCount);
    case 'groups':
      return row.groups.map((group) => group.name).join('; ');
    case 'club':
      return standing === null ? '' : clubCell(standing, row.accountId);
    case 'credit':
      return standing?.of(row.accountId).creditMinor ?? '';
    case 'points':
      return whole(standing?.of(row.accountId).points?.available ?? '');
    case 'points-waiting':
      return whole(standing?.of(row.accountId).points?.pending ?? '');
  }
}
