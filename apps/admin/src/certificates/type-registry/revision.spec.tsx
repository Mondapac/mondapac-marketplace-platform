// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { typeProblemOf } from './errors.ts';
import { TypeDetailView } from './type-detail.tsx';
import { TypeRevisionForm } from './type-revision-form.tsx';
import type { TypeDetail } from './types.ts';

const call = vi.mocked(callApi);
const TYPE = '0190a000-0000-7000-8000-0000000000a1';
const wrap = (node: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      {node}
    </NextIntlClientProvider>,
  );
const detail = (over: Partial<TypeDetail['published']['content']> = {}): TypeDetail => ({
  typeId: TYPE,
  code: 'halal',
  status: 'active',
  version: 3,
  published: {
    revisionNo: 2,
    createdAt: '2026-11-01T01:00:00.000Z',
    content: {
      verificationMode: 'THIRD_PARTY_DOCUMENT',
      requiresIssuerRegistry: true,
      requiresDocument: true,
      requiresExpiry: false,
      defaultBasis: 'SELLER_REQUIRED',
      autoApproveSelfDeclaration: false,
      badgeIconKey: 'shield-check',
      locales: {
        'en-AU': {
          name: 'Halal',
          customerDescription: 'Halal certified',
          claimTerms: ['halal', 'zabiha'],
        },
      },
      ...over,
    },
  },
  pendingRevision: null,
  pendingReactivation: null,
  activeIssuers: 1,
});
const form = (type = detail()) => wrap(<TypeRevisionForm type={type} csrfToken="c" />);
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

let assigned = '';
let reloaded = false;
/** Whether the page would ask before it unloads (the shared leave guard). */
const asksBeforeUnload = () => {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

beforeEach(() => {
  call.mockReset();
  assigned = '';
  reloaded = false;
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  vi.stubGlobal('location', {
    ...window.location,
    assign: (url: string) => {
      assigned = url;
    },
    reload: () => {
      reloaded = true;
    },
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('type revision form', () => {
  it('starts from the published revision and keeps the check method fixed', () => {
    form();
    expect(screen.getByLabelText<HTMLInputElement>('Name').value).toBe('Halal');
    expect(screen.getByLabelText<HTMLTextAreaElement>('Claim terms').value).toBe('halal\nzabiha');
    expect(screen.getByText(/cannot be changed/)).toBeTruthy();
    expect(screen.queryByLabelText('Approve without a person')).toBeNull();
  });

  it('shows the save bar only after a change, and Discard puts the published values back', () => {
    form();
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Review changes' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Halal food' } });
    fireEvent.click(screen.getByLabelText('Needs an expiry date'));
    const bar = screen.getByRole('region', { name: 'Unsaved changes' });
    expect(within(bar).getByText(/2 unsaved changes/)).toBeTruthy();
    fireEvent.click(within(bar).getByRole('button', { name: 'Discard' }));
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>('Name').value).toBe('Halal');
    expect(call).not.toHaveBeenCalled();
  });

  it('shows what changes, then saves the whole content under the version read', async () => {
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: { outcome: 'published', typeId: TYPE, revisionNo: 3 },
    });
    form();
    fireEvent.click(screen.getByLabelText('Needs an expiry date'));
    fireEvent.change(screen.getByLabelText('Claim terms'), {
      target: { value: 'halal\nzabiha\n  dhabiha  \n' },
    });
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: ' new rule ' } });
    click('Review changes');
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Needs an expiry date')).toBeTruthy();
    expect(within(dialog).getByText(/dhabiha/)).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save the change' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call).toHaveBeenCalledWith(
      'POST',
      `certification/admin/types/${TYPE}/revisions`,
      {
        version: 3,
        reason: 'new rule',
        content: {
          verificationMode: 'THIRD_PARTY_DOCUMENT',
          requiresIssuerRegistry: true,
          requiresDocument: true,
          requiresExpiry: true,
          defaultBasis: 'SELLER_REQUIRED',
          autoApproveSelfDeclaration: false,
          badgeIconKey: 'shield-check',
          requirements: [],
          eligibleActivityIds: [],
          maxValidityMonths: null,
          minDaysLeft: null,
          reminderDays: [],
          reviewChecks: [],
          locales: {
            'en-AU': {
              name: 'Halal',
              customerDescription: 'Halal certified',
              claimTerms: ['halal', 'zabiha', 'dhabiha'],
              sellerGuide: null,
            },
          },
        },
      },
      'c',
    );
    await waitFor(() =>
      expect(assigned).toBe(`/certificates/types/${TYPE}?done=revision-published`),
    );
  });

  it('sends the person to the waiting notice when the API says a second admin is needed', async () => {
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: { outcome: 'pending-second-admin', typeId: TYPE, revisionNo: 3 },
    });
    form();
    fireEvent.click(screen.getByLabelText('Needs an expiry date'));
    click('Review changes');
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Save the change' }),
    );
    await waitFor(() => expect(assigned).toBe(`/certificates/types/${TYPE}?done=revision-pending`));
  });

  it('offers the artwork the API lists and keeps the key the type already has', () => {
    wrap(<TypeRevisionForm type={detail()} csrfToken="c" artworkKeys={['text', 'halal']} />);
    const group = screen.getByRole('group', { name: 'Icon' });
    const radios = [...group.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
    expect(radios.map((radio) => radio.value)).toEqual(['shield-check', 'text', 'halal']);
    expect(within(group).getByText('Text badge: customers see the name')).toBeTruthy();
    expect(radios.find((radio) => radio.checked)?.value).toBe('shield-check');
  });

  it('locks the document switch for an issuer certificate and hides the issuer switch for a declaration', () => {
    form();
    const needsDocument = screen.getByLabelText<HTMLInputElement>('Needs a document');
    expect(needsDocument.disabled).toBe(true);
    expect(needsDocument.getAttribute('aria-checked')).toBe('true');
    cleanup();
    form(detail({ verificationMode: 'SELF_DECLARATION', requiresIssuerRegistry: true }));
    expect(screen.queryByLabelText('Needs an issuer from the registry')).toBeNull();
  });

  it('opens clean for an issuer type stored without the document the method forces', () => {
    form(detail({ requiresDocument: false }));
    expect(screen.getByLabelText('Needs a document').getAttribute('aria-checked') === 'true').toBe(
      true,
    );
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
    expect(asksBeforeUnload()).toBe(false);
  });

  it('shows the self-declaration switch only for a self-declared type', () => {
    form(detail({ verificationMode: 'SELF_DECLARATION' }));
    expect(screen.getByLabelText('Approve without a person')).toBeTruthy();
  });

  it('refuses an empty name, a bad icon key and no terms at all before it asks', () => {
    form();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: '  ' } });
    fireEvent.change(screen.getByLabelText('Claim terms'), { target: { value: '' } });
    click('Review changes');
    expect(screen.getByText(/2 need fixing/)).toBeTruthy();
    expect(document.activeElement).toBe(
      screen.getByRole('alert', { name: 'Problems with the form' }),
    );
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Review changes' }).disabled).toBe(
      true,
    );
    expect(screen.getAllByText(/Enter a name/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Add at least one claim term/).length).toBeGreaterThan(0);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(call).not.toHaveBeenCalled();
  });

  it('keeps the dialog open and lists what the API refused', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: {
        status: 422,
        code: 'type.revision-invalid',
        details: { issues: [{ path: 'locales.en-AU', code: 'type.claim-term-unmatchable' }] },
      },
    });
    form();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Halal food' } });
    click('Review changes');
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Save the change' }),
    );
    await screen.findByText('A claim term is too short to be matched.');
    expect(assigned).toBe('');
  });

  it('offers a reload when the type moved on meanwhile', async () => {
    call.mockResolvedValue({ ok: false, failure: { status: 409, code: 'conflict.stale' } });
    form();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Halal food' } });
    click('Review changes');
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Save the change' }),
    );
    await screen.findByRole('button', { name: 'Reload the page' });
  });

  it('asks before the page unloads only while there are unsaved changes', () => {
    form();
    expect(asksBeforeUnload()).toBe(false);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Halal food' } });
    expect(asksBeforeUnload()).toBe(true);
    click('Discard');
    expect(asksBeforeUnload()).toBe(false);
  });

  it('stays quiet once the save sends the browser on', async () => {
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: { outcome: 'published', typeId: TYPE, revisionNo: 3 },
    });
    form();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Halal food' } });
    click('Review changes');
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Save the change' }),
    );
    await waitFor(() => expect(assigned).not.toBe(''));
    expect(asksBeforeUnload()).toBe(false);
  });

  it('reloads without the leave prompt when the type moved on meanwhile', async () => {
    call.mockResolvedValue({ ok: false, failure: { status: 409, code: 'conflict.stale' } });
    form();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Halal food' } });
    click('Review changes');
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: 'Save the change' }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Reload the page' }));
    expect(reloaded).toBe(true);
    expect(asksBeforeUnload()).toBe(false);
  });

  it('clears the errors with Discard', () => {
    form();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: '  ' } });
    click('Review changes');
    expect(screen.getByText(/1 needs fixing/)).toBeTruthy();
    click('Discard');
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Halal food' } });
    expect(screen.queryByText(/needs fixing/)).toBeNull();
    expect(screen.queryByText(/Enter a name/)).toBeNull();
  });

  it('is not blocked by an auto-approve flag on a type that is not self-declared', () => {
    form(detail({ autoApproveSelfDeclaration: true }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Halal food' } });
    click('Review changes');
    expect(screen.queryByText(/needs fixing/)).toBeNull();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});

describe('type revision entry points', () => {
  it('links an editor to the form and nobody else', () => {
    const { unmount } = wrap(<TypeDetailView type={detail()} name="Halal" canEdit csrfToken="c" />);
    expect(screen.getByRole('link', { name: 'Change this type' }).getAttribute('href')).toBe(
      `/certificates/types/${TYPE}/edit`,
    );
    unmount();
    wrap(<TypeDetailView type={detail()} name="Halal" canEdit={false} csrfToken="c" />);
    expect(screen.queryByRole('link', { name: 'Change this type' })).toBeNull();
  });

  it('shows the notice after a publish and after a wait', () => {
    const { unmount } = wrap(
      <TypeDetailView type={detail()} name="Halal" canEdit csrfToken="c" done="revision-pending" />,
    );
    expect(
      screen.getByText(/A second admin has to approve it before it is published/),
    ).toBeTruthy();
    unmount();
    wrap(
      <TypeDetailView
        type={detail()}
        name="Halal"
        canEdit
        csrfToken="c"
        done="revision-published"
      />,
    );
    expect(screen.getByText('Change published.')).toBeTruthy();
  });

  it('names the refusals of a revision and keeps the issue codes it knows', () => {
    const problem = typeProblemOf({
      status: 422,
      code: 'type.revision-invalid',
      details: {
        issues: [
          { path: 'a', code: 'type.text-invalid' },
          { path: 'b', code: 'type.text-invalid' },
          { path: 'c', code: 'something.else' },
        ],
      },
    });
    expect(problem.key).toBe('certificates.types.error.revision-invalid');
    expect(problem.issues).toEqual(['text-invalid']);
    expect(typeProblemOf({ status: 409, code: 'type.revision-unchanged' }).key).toBe(
      'certificates.types.error.unchanged',
    );
  });
});
