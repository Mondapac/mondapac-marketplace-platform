// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import messages from '../../messages/en.json';
import { StepList, StepProgress } from './step-list.tsx';
import { canSend, stepViews } from './step-states.ts';
import type { SetupStepKey } from './steps.ts';
import type { MyFile } from './types.ts';

afterEach(cleanup);

const complete: MyFile = {
  version: 3,
  status: 'ready-to-submit',
  submission: null,
  latestWithdrawal: null,
  draftComplete: true,
  missing: [],
  general: { storeName: 'Noor', businessName: 'Noor Pty Ltd', phone: '0400', contactEmail: null },
  address: { line1: '1 Queen St' },
  registeredAddress: null,
  serviceArea: null,
  outsideServiceArea: false,
  timezone: null,
  slug: 'noor',
  identifier: { value: '51824753556', display: '51 824 753 556' },
  taxRegistration: { registered: false, effectiveFrom: null },
  registerResult: 'matched',
  zoneOptions: [],
};
const fresh: MyFile = {
  ...complete,
  status: 'details-incomplete',
  missing: ['identifier', 'taxRegistration', 'businessName', 'phone', 'storeName', 'slug'],
  general: { storeName: null, businessName: null, phone: null, contactEmail: null },
};

const wrap = (node: ReactNode) => (
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    {node}
  </NextIntlClientProvider>
);
/** Each step as it reads, with where it leads. */
function list(file: MyFile, current: SetupStepKey) {
  const sent = file.status === 'awaiting-review';
  render(wrap(<StepList steps={stepViews(file)} current={current} sent={sent} />));
  const nav = screen.getByRole('navigation', { name: 'Steps' });
  return within(nav)
    .getAllByRole('listitem')
    .map((item) => [
      item.textContent.replace(/^\d/, ''),
      item.querySelector('a')?.getAttribute('href') ?? null,
    ]);
}

describe('the list of steps beside a step', () => {
  it('says what is left, and opens only what can be opened', () => {
    expect(list(fresh, 'business')).toEqual([
      ['Your business, In progress', '/account-setup/business-details'],
      // The store name is kept only with a phone, so this page would send the seller back.
      ['Your store, 2 fields left', null],
      ['Where you work, Done', '/account-setup/address'],
      ['Check and send, Opens when the other steps are done', null],
    ]);
    const here = screen.getByRole('link', { current: 'step' });
    expect(here.getAttribute('href')).toBe('/account-setup/business-details');
  });

  it('opens the last step once nothing holds the application back', () => {
    expect(list(complete, 'address').at(-1)).toEqual([
      'Check and send, Ready to send',
      '/account-setup/review',
    ]);
  });

  it('marks what needs the seller although every detail is saved', () => {
    const file: MyFile = {
      ...complete,
      registerResult: 'not-matched',
      outsideServiceArea: true,
      status: 'changes-needed',
      changesRequested: {
        requestedAt: '2026-12-20T01:00:00Z',
        changes: [{ part: 'slug', reason: 'unclear', note: null, changed: false }],
      },
    };
    expect(list(file, 'review').map(([text]) => text)).toEqual([
      'Your business, Needs attention',
      'Your store, Needs attention',
      'Where you work, Needs attention',
      'Check and send, Waiting',
    ]);
  });

  it('asks for nothing while the application waits', () => {
    const waiting: MyFile = {
      ...complete,
      status: 'awaiting-review',
      missing: ['slug'],
      registerResult: 'not-matched',
    };
    expect(list(waiting, 'store')).toEqual([
      ['Your business, Done', '/account-setup/business-details'],
      ['Your store, Done', '/account-setup/store'],
      ['Where you work, Done', '/account-setup/address'],
      ['Check and send, Awaiting review', '/account-setup/review'],
    ]);
  });

  it('does not promise the last step to a seller who cannot send', () => {
    const steps = stepViews({ ...complete, status: 'not-approved' });
    render(wrap(<StepList steps={steps} current="store" closed />));
    const last = screen.getAllByRole('listitem').at(-1);
    expect(last?.textContent).toBe('4Check and send, Waiting');
    expect(last?.querySelector('a')).toBeNull();
  });

  it('counts the asked change of a step that also has fields left', () => {
    const views = stepViews({
      ...fresh,
      status: 'changes-needed',
      changesRequested: {
        requestedAt: '2026-12-20T01:00:00Z',
        changes: [{ part: 'slug', reason: 'unclear', note: null, changed: false }],
      },
    });
    expect(views[1]).toMatchObject({ state: 'needs', reason: 'asked', asked: 1, left: 2 });
  });

  it('gives a phone the number of the step and the way to all of them', () => {
    render(wrap(<StepProgress current="address" />));
    expect(screen.getByText('Step 3 of 4')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'All steps' }).getAttribute('href')).toBe(
      '/account-setup',
    );
  });
});

describe('canSend', () => {
  it.each<[string, Partial<MyFile>, boolean]>([
    ['every detail saved', {}, true],
    ['a detail missing', { missing: ['slug'] }, false],
    ['a number the register does not know', { registerResult: 'not-matched' }, false],
    ['an address outside our areas', { outsideServiceArea: true }, false],
    ['an application that waits', { status: 'awaiting-review' }, false],
    ['a refusal', { status: 'not-approved' }, false],
    ['a refusal, with another try', { status: 'not-approved', mayApplyAgain: true }, true],
  ])('%s: %s', (_, change, answer) => {
    expect(canSend({ ...complete, ...change })).toBe(answer);
  });
});
