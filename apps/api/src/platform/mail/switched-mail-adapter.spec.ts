import { Logger } from '@nestjs/common';
import { testMarketId } from '../../../test/support/test-config';
import { NestedUnitOfWorkError } from '../unit-of-work/errors';
import { LiveMailSendingSwitch } from './live-mail-sending-switch';
import type { MailBlocks } from './mail-blocks';
import { MailSendError, type OutgoingMail } from './mail-transport';
import { SwitchedMailAdapter } from './switched-mail-adapter';

// Which way a mail goes, and what an address that bounced or complained still gets (Connections PR 9).

const AU = testMarketId('AU');
const ORDER: OutgoingMail = {
  mail: 'notifications.order-confirmation',
  marketId: AU,
  family: 'account',
  to: 'someone@example.test',
  from: { address: 'no-reply@au.mondapac.test', name: 'Mondapac' },
  subject: 's',
  text: 't',
};
const REMINDER: OutgoingMail = { ...ORDER, mail: 'notifications.cart-reminder-first' };

describe('SwitchedMailAdapter', () => {
  let went: string[];
  let blocks: MailBlocks['stopping'];
  let live: LiveMailSendingSwitch;
  let sesError: Error | null;
  let setUp: boolean;
  let logged: string;
  beforeEach(() => {
    went = [];
    logged = '';
    sesError = null;
    setUp = true;
    blocks = () => Promise.resolve(null);
    live = new LiveMailSendingSwitch();
    live.publish(AU, false);
    for (const level of ['log', 'error'] as const) {
      jest
        .spyOn(Logger.prototype, level)
        .mockImplementation((...line: unknown[]) => void (logged += JSON.stringify(line)));
    }
  });
  afterEach(() => jest.restoreAllMocks());
  const send = (mail: OutgoingMail) =>
    new SwitchedMailAdapter(
      { send: () => Promise.resolve(void went.push('before')) },
      {
        send: () =>
          sesError === null ? Promise.resolve(void went.push('ses')) : Promise.reject(sesError),
      },
      live,
      { stopping: (mail) => blocks(mail) },
      setUp,
      20,
    ).send(mail);

  it('goes as before until the Market’s switch is on, and asks for no block then', async () => {
    blocks = () => Promise.reject(new Error('must not be asked'));
    await send(ORDER);
    live.publish(testMarketId('ZZ'), true);
    await send(ORDER);
    expect(went).toEqual(['before', 'before']);
    blocks = () => Promise.resolve(null);
    live.publish(AU, true);
    await send(ORDER);
    live.publish(AU, false);
    await send(ORDER);
    expect(went.slice(2)).toEqual(['ses', 'before']);
  });

  it('never falls back when Amazon SES cannot send, as after a removed key', async () => {
    live.publish(AU, true);
    sesError = new MailSendError('mail.transport-unconfigured');
    await expect(send(ORDER)).rejects.toBe(sesError);
    expect(went).toEqual([]);
  });

  it('sends the admin’s test through Amazon SES also while the switch is off', async () => {
    await send({ ...ORDER, route: 'amazon-ses' });
    expect(went).toEqual(['ses']);
    // The same mail as a test of its text has no right to that way.
    await send({ ...ORDER, mail: 'notifications.email-sending-test' });
    expect(went).toEqual(['ses', 'before']);
  });

  it('guesses no way while the switch could not be read, except on a server without Amazon SES', async () => {
    live = new LiveMailSendingSwitch();
    await expect(send(ORDER)).rejects.toMatchObject({ code: 'mail.transport-unreachable' });
    expect(went).toEqual([]);
    setUp = false;
    await send(ORDER);
    expect(went).toEqual(['before']);
    // The switch is the Market's: on also where one server lost its settings, and then no way back.
    live.publish(AU, true);
    await send(ORDER);
    expect(went).toEqual(['before', 'ses']);
  });

  it('leaves out a mail to a blocked address, and fails one that is marketing or asks for it', async () => {
    live.publish(AU, true);
    blocks = () => Promise.resolve('bounce');
    await send(ORDER);
    for (const mail of [REMINDER, { ...ORDER, whenBlocked: 'fail' as const }]) {
      await expect(send(mail)).rejects.toMatchObject({ code: 'mail.recipient-blocked' });
    }
    expect(went).toEqual([]);
    expect(logged).toContain('"reason":"bounce"');
    expect(logged).not.toContain('someone');
  });

  it.each<[string, MailBlocks['stopping']]>([
    ['fails', () => Promise.reject(new Error('down'))],
    ['takes too long', () => new Promise(() => undefined)],
  ])('keeps marketing back and lets the rest go when the look %s', async (_case, broken) => {
    live.publish(AU, true);
    blocks = broken;
    await send(ORDER);
    expect(went).toEqual(['ses']);
    await expect(send(REMINDER)).rejects.toMatchObject({ code: 'mail.transport-unconfigured' });
    expect(went).toEqual(['ses']);
  });

  it('shows the mistake of a caller that sends inside a unit of work', async () => {
    live.publish(AU, true);
    const nested = new NestedUnitOfWorkError();
    blocks = () => Promise.reject(nested);
    await expect(send(ORDER)).rejects.toBe(nested);
  });
});
