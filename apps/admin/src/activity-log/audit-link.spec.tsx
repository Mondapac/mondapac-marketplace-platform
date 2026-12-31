// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it } from 'vitest';
import messages from '../../messages/en.json';
import { ACTIVITY_ADDRESS } from './address.ts';
import {
  auditEntryOfSeller,
  auditOfPerson,
  auditOfRecord,
  auditOfSeller,
  AuditRecordLink,
  canSeeAuditLog,
} from './audit-link.tsx';

const ID = '0190a000-0000-7000-8000-0000000000a1';
const read = (href: string) => {
  const url = new URL(href, 'https://admin.example.test');
  expect(url.pathname).toBe('/security/activity');
  return ACTIVITY_ADDRESS.read(url.searchParams);
};

afterEach(cleanup);

describe('links to the Audit log', () => {
  // Read back with the page's own reader: a link the page drops would open the whole log.
  it('open the Activity page on what they name, over all time', () => {
    expect(read(auditOfRecord(ID)).filters).toEqual({ target: ID });
    expect(read(auditOfPerson(ID)).filters).toEqual({ actor: ID });
    expect(read(auditOfSeller(ID)).filters).toEqual({ seller: ID });
    expect(read(auditEntryOfSeller(ID, ID))).toMatchObject({
      filters: { seller: ID },
      entry: ID,
    });
  });

  it('are for the key of that page only', () => {
    expect(canSeeAuditLog(['security.audit-log.view'])).toBe(true);
    expect(canSeeAuditLog(['security.centre.view', 'sellers.seller-activity.view'])).toBe(false);
  });

  it('name the record for a screen reader, and stay away for an id the log cannot hold', () => {
    const show = (id: string) =>
      render(
        <NextIntlClientProvider locale="en-AU" messages={messages}>
          <AuditRecordLink id={id} of="Cedar Lane" />
        </NextIntlClientProvider>,
      );
    show(ID);
    expect(screen.getByRole('link', { name: /Cedar Lane/ }).textContent).toBe('Audit log');
    cleanup();
    show('x');
    expect(screen.queryByRole('link')).toBeNull();
  });
});
