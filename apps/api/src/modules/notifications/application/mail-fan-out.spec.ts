import type { MailMessage, MailTransport } from '../../../platform/mail/mail-transport';
import { fanOut } from './mail-fan-out';

// The admin alert mails' sender: one after another, each within its timeout, all within the
// budget; a failure is a count, never a throw, and no timer is left behind.

const message = (to: string) => ({ to }) as MailMessage;

describe('fanOut', () => {
  afterEach(() => jest.useRealTimers());

  it('sends every message in order and counts them', async () => {
    const sent: string[] = [];
    const transport: MailTransport = {
      send: (m) => {
        sent.push(m.to);
        return Promise.resolve();
      },
    };
    const counts = await fanOut(transport, [message('a'), message('b')], {
      sendTimeoutMs: 1000,
      budgetMs: 5000,
    });
    expect(counts).toEqual({ sent: 2, failed: 0, notAttempted: 0 });
    expect(sent).toEqual(['a', 'b']);
  });

  it('counts a rejected send as failed and goes on', async () => {
    const transport: MailTransport = {
      send: (m) => (m.to === 'a' ? Promise.reject(new Error('down')) : Promise.resolve()),
    };
    expect(
      await fanOut(transport, [message('a'), message('b')], {
        sendTimeoutMs: 1000,
        budgetMs: 5000,
      }),
    ).toEqual({ sent: 1, failed: 1, notAttempted: 0 });
  });

  it('cuts off a send past its timeout, and starts none once the budget is spent', async () => {
    jest.useFakeTimers();
    const transport: MailTransport = { send: () => new Promise(() => undefined) };
    const running = fanOut(transport, [message('a'), message('b'), message('c')], {
      sendTimeoutMs: 100,
      budgetMs: 150,
    });
    await jest.advanceTimersByTimeAsync(100);
    await jest.advanceTimersByTimeAsync(100);
    expect(await running).toEqual({ sent: 0, failed: 2, notAttempted: 1 });
    expect(jest.getTimerCount()).toBe(0);
  });
});
