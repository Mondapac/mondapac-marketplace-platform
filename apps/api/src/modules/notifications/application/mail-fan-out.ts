import type { MailMessage, MailTransport } from '../../../platform/mail/mail-transport';

/** How long sends may take: one send, and all sends of one fan-out from the first. */
export interface FanOutLimits {
  readonly sendTimeoutMs: number;
  readonly budgetMs: number;
}

/** How a fan-out went: counts only. */
export interface FanOutCounts {
  readonly sent: number;
  /** Not confirmed: rejected, or cut off by its timeout or the budget (it may still arrive). */
  readonly failed: number;
  readonly notAttempted: number;
}

/**
 * Sends one message after another within the budget, which starts with the first send. A send
 * that has not settled within its timeout counts as failed and is no longer awaited; once the
 * budget is spent no further send starts, and every timer is cleared before it returns. Never
 * throws. Used by the admin alert mails (the Offer queue backlog, the SEO indexing change).
 */
export async function fanOut(
  transport: MailTransport,
  messages: readonly MailMessage[],
  limits: FanOutLimits,
): Promise<FanOutCounts> {
  const budget = new AbortController();
  const budgetTimer = setTimeout(() => budget.abort(), limits.budgetMs);
  let sent = 0;
  let failed = 0;
  let attempted = 0;
  try {
    for (const message of messages) {
      if (budget.signal.aborted) break;
      attempted += 1;
      if ((await sendWithin(transport, message, budget.signal, limits.sendTimeoutMs)) === 'sent') {
        sent += 1;
      } else failed += 1;
    }
  } finally {
    clearTimeout(budgetTimer);
  }
  return { sent, failed, notAttempted: messages.length - attempted };
}

async function sendWithin(
  transport: MailTransport,
  message: MailMessage,
  budget: AbortSignal,
  timeoutMs: number,
): Promise<'sent' | 'failed'> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  // Never rejects: a failure is a count, and an abandoned send cannot surface later.
  const attempt = transport.send(message).then(
    () => 'sent' as const,
    () => 'failed' as const,
  );
  const cutOff = new Promise<'failed'>((resolve) => {
    timer = setTimeout(() => resolve('failed'), timeoutMs);
    onAbort = () => resolve('failed');
    budget.addEventListener('abort', onAbort, { once: true });
  });
  try {
    return await Promise.race([attempt, cutOff]);
  } finally {
    clearTimeout(timer);
    if (onAbort !== undefined) budget.removeEventListener('abort', onAbort);
  }
}
