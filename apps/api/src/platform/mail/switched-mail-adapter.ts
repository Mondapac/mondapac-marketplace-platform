import { Logger } from '@nestjs/common';
import { NestedUnitOfWorkError } from '../unit-of-work/errors';
import type { LiveMailSendingSwitch } from './live-mail-sending-switch';
import type { MailBlockReason, MailBlocks } from './mail-blocks';
import { MailSendError, type MailAdapter, type OutgoingMail } from './mail-transport';
import { isOfferingMail } from './texts/mail-registry';

/** How long a mail waits for the look at the blocked addresses. */
export const MAIL_BLOCKS_DEADLINE_MS = 500;

/**
 * Sends each mail the way its Market chose. Off: as before the switch (`before`), nothing else is
 * asked. On: through Amazon SES, and a mail that cannot go that way fails; it never falls back to the
 * other one, so a removed key really stops the mail. Not read yet, on a
 * server that is set up for it: the mail fails and is tried again, and no way is guessed.
 *
 * A mail through Amazon SES is not sent to an address that bounced or complained. Marketing and a mail
 * with `whenBlocked: 'fail'` throw `mail.recipient-blocked`; every other one is left out and logged,
 * so that no delivery is tried again and no public answer tells which addresses are blocked. When the
 * look fails or takes too long, marketing waits and every other mail goes out.
 */
export class SwitchedMailAdapter implements MailAdapter {
  readonly #logger = new Logger('SwitchedMailAdapter');

  constructor(
    private readonly before: MailAdapter,
    private readonly ses: MailAdapter,
    private readonly live: Pick<LiveMailSendingSwitch, 'stateOf'>,
    private readonly blocks: MailBlocks,
    /** Whether this server is set up for Amazon SES; without it an unread switch counts as off. */
    private readonly sesSetUp: boolean,
    private readonly deadlineMs: number = MAIL_BLOCKS_DEADLINE_MS,
  ) {}

  async send(mail: OutgoingMail): Promise<void> {
    if (mail.route !== 'amazon-ses') {
      const on = this.live.stateOf(mail.marketId) ?? (this.sesSetUp ? null : false);
      if (on === null) {
        this.#logger.error({ msg: 'mail.switch-not-read', marketId: mail.marketId });
        throw new MailSendError('mail.transport-unreachable');
      }
      if (!on) return this.before.send(mail);
    }
    const reason = await this.#stopping(mail);
    if (reason === null) return this.ses.send(mail);
    this.#logger.log({
      msg: 'mail.recipient-blocked',
      mail: mail.mail,
      reason,
      marketId: mail.marketId,
    });
    if (mail.whenBlocked === 'fail' || isOfferingMail(mail.mail, mail.family)) {
      throw new MailSendError('mail.recipient-blocked');
    }
  }

  async #stopping(mail: OutgoingMail): Promise<MailBlockReason | null> {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error('late')), this.deadlineMs);
    });
    const asked = this.blocks.stopping(mail);
    try {
      return await Promise.race([asked, late]);
    } catch (error) {
      // A caller's mistake, not an unreadable store.
      if (error instanceof NestedUnitOfWorkError) throw error;
      this.#logger.error({
        msg: 'mail.blocks-unreadable',
        mail: mail.mail,
        marketId: mail.marketId,
      });
      if (isOfferingMail(mail.mail, mail.family)) {
        throw new MailSendError('mail.transport-unconfigured');
      }
      return null;
    } finally {
      clearTimeout(timer);
      // One that answers after the deadline must not end the process.
      asked.catch(() => undefined);
    }
  }
}
