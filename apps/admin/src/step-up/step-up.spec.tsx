// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi, type ApiResult } from '../api/client.ts';
import {
  StepUpProvider,
  STEP_UP_CANCELLED,
  useGuardedCall,
  useStepUpProof,
  type ProofSubject,
} from './step-up.tsx';

const call = vi.mocked(callApi);
const PATH = 'wallet/admin/credits';
const VERIFY = 'identity/admin/step-up/verify';

const refused = (status: number, code: string, details?: object) => ({
  ok: false as const,
  failure: { status, code, ...(details ? { details } : {}) },
});
const required = (actionKey = 'wallet.credit.issue') =>
  refused(403, 'second-factor.required', { actionKey });
const done = { ok: true as const, status: 200, body: { code: 'done' } };
const verified = { ok: true as const, status: 200, body: { code: 'step-up-verified' } };

/** A screen that runs one guarded call and prints what came back. */
function Probe({ proofFor }: { readonly proofFor?: ProofSubject | undefined }) {
  const guarded = useGuardedCall();
  const [answer, setAnswer] = useState<string>('');
  return (
    <>
      <button
        type="button"
        onClick={() =>
          void guarded('POST', PATH, {}, 'csrf-1', proofFor).then((result: ApiResult<unknown>) =>
            setAnswer(result.ok ? 'ok' : result.failure.code),
          )
        }
      >
        Run
      </button>
      <output>{answer}</output>
    </>
  );
}

function show(withProvider = true, proofFor?: ProofSubject) {
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      {withProvider ? (
        <StepUpProvider>
          <Probe proofFor={proofFor} />
        </StepUpProvider>
      ) : (
        <Probe proofFor={proofFor} />
      )}
    </NextIntlClientProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Run' }));
}

const answer = () => screen.getByRole('status');
const boxes = () => screen.getAllByRole('textbox', { name: /Digit \d of 6/ });
function typeCode(code: string) {
  fireEvent.paste(boxes()[0] as HTMLElement, { clipboardData: { getData: () => code } });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.useRealTimers();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('step-up code dialog', () => {
  it('asks for a code naming the action, verifies it for that action, then repeats the request', async () => {
    call.mockResolvedValueOnce(required()).mockResolvedValueOnce(verified);
    call.mockResolvedValueOnce(done);
    show();
    const dialog = await screen.findByRole('dialog', { name: 'Confirm it is you' });
    expect(dialog.textContent).toContain(
      'Enter the 6-digit code from your authenticator app to issue store credit',
    );
    typeCode('123 456');
    await waitFor(() => expect(answer().textContent).toBe('ok'));
    expect(call.mock.calls).toEqual([
      ['POST', PATH, {}, 'csrf-1'],
      ['POST', VERIFY, { actionKey: 'wallet.credit.issue', code: '123456' }, 'csrf-1'],
      ['POST', PATH, {}, 'csrf-1'],
    ]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('sends the subject with the code when the request asks for the action it belongs to', async () => {
    call.mockResolvedValueOnce(required('certification.type.self-approve'));
    call.mockResolvedValueOnce(verified).mockResolvedValueOnce(done);
    show(true, { actionKey: 'certification.type.self-approve', subject: 'type-1:prop-1:4' });
    const dialog = await screen.findByRole('dialog', { name: 'Confirm it is you' });
    expect(dialog.textContent).toContain('approve this certificate type yourself');
    typeCode('123456');
    await waitFor(() => expect(answer().textContent).toBe('ok'));
    expect(call.mock.calls[1]).toEqual([
      'POST',
      VERIFY,
      {
        actionKey: 'certification.type.self-approve',
        code: '123456',
        subject: 'type-1:prop-1:4',
      },
      'csrf-1',
    ]);
  });

  it('sends the subject that the refusal names, when the screen gives none', async () => {
    const actionKey = 'languages.mail-translation.approve';
    call.mockResolvedValueOnce(
      refused(403, 'second-factor.required', { actionKey, subject: 'mail-translation:ab12' }),
    );
    call.mockResolvedValueOnce(verified).mockResolvedValueOnce(done);
    show();
    const dialog = await screen.findByRole('dialog', { name: 'Confirm it is you' });
    expect(dialog.textContent).toContain('approve the translation of a protected email text');
    typeCode('123456');
    await waitFor(() => expect(answer().textContent).toBe('ok'));
    expect(call.mock.calls[1]?.[2]).toEqual({
      actionKey,
      code: '123456',
      subject: 'mail-translation:ab12',
    });
  });

  it('keeps the subject back when the request asks for another action', async () => {
    call.mockResolvedValueOnce(required()).mockResolvedValueOnce(verified);
    call.mockResolvedValueOnce(done);
    show(true, { actionKey: 'certification.type.self-approve', subject: 'type-1:prop-1:4' });
    await screen.findByRole('dialog');
    typeCode('123456');
    await waitFor(() => expect(answer().textContent).toBe('ok'));
    expect(call.mock.calls[1]?.[2]).toEqual({ actionKey: 'wallet.credit.issue', code: '123456' });
  });

  it('never hands the subject to the plain call outside the provider', async () => {
    call.mockResolvedValueOnce(done);
    show(false, { actionKey: 'certification.type.self-approve', subject: 'type-1:prop-1:4' });
    await waitFor(() => expect(answer().textContent).toBe('ok'));
    expect(call.mock.calls).toEqual([['POST', PATH, {}, 'csrf-1']]);
  });

  it('hands a failed repeat back to the screen, which shows its own error', async () => {
    call.mockResolvedValueOnce(required()).mockResolvedValueOnce(verified);
    call.mockResolvedValueOnce(refused(409, 'conflict.stale'));
    show();
    await screen.findByRole('dialog');
    typeCode('123456');
    await waitFor(() => expect(answer().textContent).toBe('conflict.stale'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('clears the boxes and refocuses on a wrong code, and repeats nothing', async () => {
    call
      .mockResolvedValueOnce(required())
      .mockResolvedValueOnce(refused(400, 'second-factor.invalid'));
    show();
    await screen.findByRole('dialog');
    typeCode('111111');
    expect(await screen.findByText(/That code is not right/)).toBeTruthy();
    expect(boxes().every((box) => (box as HTMLInputElement).value === '')).toBe(true);
    expect(document.activeElement).toBe(boxes()[0]);
    expect(call).toHaveBeenCalledTimes(2);
  });

  it('counts down a lock-out with the boxes read-only and Verify off', async () => {
    call
      .mockResolvedValueOnce(required())
      .mockResolvedValueOnce(refused(429, 'second-factor.locked', { retryAfterSeconds: 90 }));
    show();
    await screen.findByRole('dialog');
    vi.useFakeTimers({ shouldAdvanceTime: true });
    typeCode('111111');
    const banner = await screen.findByText(/Too many wrong codes\. Try again in 2 minutes\./);
    expect(banner.textContent).toContain('(1:30 left)');
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Cancel' })),
    );
    expect(boxes().every((box) => (box as HTMLInputElement).readOnly)).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Verify' }).disabled).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(91_000);
    });
    expect(screen.queryByText(/Too many wrong codes/)).toBeNull();
    expect(boxes().every((box) => !(box as HTMLInputElement).readOnly)).toBe(true);
  });

  it('never sends part of an app code', async () => {
    call.mockResolvedValueOnce(required());
    show();
    await screen.findByRole('dialog');
    typeCode('123');
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }));
    expect(await screen.findByText('Enter all 6 digits.')).toBeTruthy();
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('names the pickup code reissue in the dialog (BUG-051)', async () => {
    call.mockResolvedValueOnce(required('ordering.pickup-code.reissue'));
    show();
    const dialog = await screen.findByRole('dialog', { name: 'Confirm it is you' });
    expect(dialog.textContent).toContain(
      'Enter the 6-digit code from your authenticator app to issue a new pickup code.',
    );
  });

  it('names no action from a key that is not action-shaped', async () => {
    call.mockResolvedValueOnce(required('identity'));
    show();
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('do this');
  });

  it('takes a backup code, with spaces and hyphens removed', async () => {
    call.mockResolvedValueOnce(required()).mockResolvedValueOnce(verified);
    call.mockResolvedValueOnce(done);
    show();
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: 'Use a recovery code instead' }));
    expect(screen.getByRole('dialog', { name: 'Use a recovery code' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Recovery code'), { target: { value: 'AAAAA-BBBBB' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }));
    await waitFor(() => expect(answer().textContent).toBe('ok'));
    expect(call.mock.calls[1]).toEqual([
      'POST',
      VERIFY,
      { actionKey: 'wallet.credit.issue', code: 'AAAAABBBBB' },
      'csrf-1',
    ]);
  });

  it('answers cancelled when closed, and repeats nothing', async () => {
    call.mockResolvedValueOnce(required('wallet.credit.approve'));
    show();
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('decide a credit request');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(answer().textContent).toBe(STEP_UP_CANCELLED));
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('sends a member without two-step to Security', async () => {
    call.mockResolvedValueOnce(
      refused(403, 'second-factor.enrolment-required', { actionKey: 'wallet.settings.change' }),
    );
    show();
    const dialog = await screen.findByRole('dialog', {
      name: 'Set up two-step verification first',
    });
    expect(dialog.textContent).toContain(
      'To change the wallet switch you need two-step verification',
    );
    expect(screen.getByRole('link', { name: 'Set up two-step' }).getAttribute('href')).toBe(
      '/account/profile',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(answer().textContent).toBe(STEP_UP_CANCELLED));
  });

  it('keeps the dialog open with a message when the check cannot be reached', async () => {
    call.mockResolvedValueOnce(required()).mockResolvedValueOnce(refused(0, 'network'));
    show();
    await screen.findByRole('dialog');
    typeCode('123456');
    expect(await screen.findByText(/We could not reach the server/)).toBeTruthy();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('passes every other answer through untouched', async () => {
    call.mockResolvedValueOnce(refused(403, 'access.denied'));
    show();
    await waitFor(() => expect(answer().textContent).toBe('access.denied'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('outside the provider the call goes as it is', async () => {
    call.mockResolvedValueOnce(required());
    show(false);
    await waitFor(() => expect(answer().textContent).toBe('second-factor.required'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('step-up code dialog: admin extras', () => {
  it('shows the wait-for-the-next-code note', async () => {
    call.mockResolvedValueOnce(required());
    show();
    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('Wait for your authenticator app to show a new code');
  });

  it('assumes a minute when a lock-out names no wait', async () => {
    call
      .mockResolvedValueOnce(required())
      .mockResolvedValueOnce(refused(429, 'second-factor.locked'));
    show();
    await screen.findByRole('dialog');
    typeCode('111111');
    expect(await screen.findByText(/Try again in 1 minute\./)).toBeTruthy();
  });

  it('treats a throttled answer like a lock-out', async () => {
    call
      .mockResolvedValueOnce(required())
      .mockResolvedValueOnce(refused(429, 'request.throttled', { retryAfterSeconds: 300 }));
    show();
    await screen.findByRole('dialog');
    typeCode('111111');
    expect(await screen.findByText(/Try again in 5 minutes\./)).toBeTruthy();
  });

  it('asks for a reload on a refused session or CSRF token', async () => {
    call.mockResolvedValueOnce(required()).mockResolvedValueOnce(refused(403, 'request.csrf'));
    show();
    await screen.findByRole('dialog');
    typeCode('111111');
    expect(await screen.findByText(/Reload the page and try again/)).toBeTruthy();
  });

  it('switches to the set-up view when no two-step is set up', async () => {
    call
      .mockResolvedValueOnce(required())
      .mockResolvedValueOnce(refused(409, 'second-factor.unavailable'));
    show();
    await screen.findByRole('dialog');
    typeCode('111111');
    expect(
      await screen.findByRole('dialog', { name: 'Set up two-step verification first' }),
    ).toBeTruthy();
  });

  it('maps validation.failed to the same wrong-code message', async () => {
    call.mockResolvedValueOnce(required()).mockResolvedValueOnce(refused(400, 'validation.failed'));
    show();
    await screen.findByRole('dialog');
    typeCode('111111');
    expect(await screen.findByText(/That code is not right/)).toBeTruthy();
  });

  it('does not keep a proof: a second protected call asks again', async () => {
    call
      .mockResolvedValueOnce(required())
      .mockResolvedValueOnce(verified)
      .mockResolvedValueOnce(done)
      .mockResolvedValueOnce(required());
    show();
    await screen.findByRole('dialog');
    typeCode('123456');
    await waitFor(() => expect(answer().textContent).toBe('ok'));
    fireEvent.click(screen.getByRole('button', { name: 'Run' }));
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });
});

/** A screen that asks for a proof for a refusal it got another way (a file download). */
function ProofProbe({
  failure,
  csrf,
}: {
  readonly failure: ApiFailureLike;
  readonly csrf?: string;
}) {
  const prove = useStepUpProof();
  const [answers, setAnswers] = useState<readonly string[]>([]);
  const record = (value: string) => setAnswers((current) => [...current, value]);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          void prove(failure, csrf).then(record);
          void prove(failure, csrf).then(record);
        }}
      >
        Prove
      </button>
      <output aria-label="Proofs">{answers.join('|')}</output>
    </>
  );
}
type ApiFailureLike = Parameters<ReturnType<typeof useStepUpProof>>[0];

describe('step-up proof for a call made outside the guarded client', () => {
  const proofs = () => screen.getByRole('status', { name: 'Proofs' });
  const showProof = (failure: ApiFailureLike, csrf: string | null = 'csrf-1') => {
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <StepUpProvider>
          <ProofProbe failure={failure} {...(csrf === null ? {} : { csrf })} />
        </StepUpProvider>
      </NextIntlClientProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Prove' }));
  };

  it('asks nothing for a refusal that is not a step-up, or without a CSRF token', async () => {
    showProof({ status: 409, code: 'conflict.stale' });
    await waitFor(() => expect(proofs().textContent).toBe('not-asked|not-asked'));
    cleanup();
    showProof({ status: 403, code: 'second-factor.required', details: { actionKey: 'x.y' } }, null);
    await waitFor(() => expect(proofs().textContent).toBe('not-asked|not-asked'));
    expect(call).not.toHaveBeenCalled();
  });

  it('opens one dialog for two refusals at once, and answers verified once the code is good', async () => {
    call.mockResolvedValueOnce(verified);
    showProof({
      status: 403,
      code: 'second-factor.required',
      details: { actionKey: 'customers.customers.export' },
    });
    expect(await screen.findAllByRole('dialog', { name: 'Confirm it is you' })).toHaveLength(1);
    typeCode('123456');
    // The second ask, made while the dialog was open, is answered "cancelled" at once.
    await waitFor(() => expect(proofs().textContent).toBe('cancelled|verified'));
    expect(call).toHaveBeenCalledWith(
      'POST',
      VERIFY,
      { actionKey: 'customers.customers.export', code: '123456' },
      'csrf-1',
    );
  });

  it('answers cancelled when the dialog is closed', async () => {
    showProof({
      status: 403,
      code: 'second-factor.required',
      details: { actionKey: 'customers.customers.export' },
    });
    const dialog = await screen.findByRole('dialog', { name: 'Confirm it is you' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(proofs().textContent).toBe('cancelled|cancelled'));
  });
});
