// A buyer's message to support from the storefront contact form (footer pages phase 2,
// /help/contact). The form works without JavaScript; the storefront server sends it here. The
// message goes by mail to the Market's support address (the same address admins set in Settings),
// because there is no support queue yet. Plain text only: the mail transport lays it out (Mondapac
// email standard v1.0) and escapes every value in HTML. The mail goes to the support team, never
// to the buyer, so it holds the buyer's own words; they are never logged.

/** The topics of the contact form, in its order. */
export const SUPPORT_TOPICS = [
  'order-problem',
  'delivery',
  'refund',
  'account',
  'certificates',
  'selling',
  'other',
] as const;
export type SupportTopic = (typeof SUPPORT_TOPICS)[number];

const TOPIC_LABEL: Readonly<Record<SupportTopic, string>> = {
  'order-problem': 'Order problem',
  delivery: 'Delivery',
  refund: 'Refund',
  account: 'Account',
  certificates: 'Certificates',
  selling: 'Selling on Mondapac',
  other: 'Something else',
};

export const SUPPORT_MESSAGE_LIMITS = {
  name: 100,
  email: 254,
  orderReference: 40,
  messageMin: 10,
  messageMax: 3000,
} as const;

export interface SupportMessage {
  readonly name: string;
  readonly email: string;
  readonly orderReference: string | null;
  readonly topic: SupportTopic;
  readonly message: string;
}

export interface SupportMessageProblem {
  readonly path: string;
  readonly code: 'required' | 'type' | 'length' | 'format' | 'enum';
}

const EMAIL = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/u;
const ORDER_REFERENCE = /^[A-Za-z0-9][A-Za-z0-9-]*$/u;
// Line breaks and other control characters are never kept in a one-line value.
const CONTROL = /[\p{Cc}\u2028\u2029]/gu;
/** The message keeps its line breaks; other control characters go. */
const cleanMessage = (raw: string): string =>
  raw
    .replace(/\r\n?/gu, '\n')
    .replace(/\p{Cc}/gu, (c) => (c === '\n' ? c : ''))
    .trim();

const oneLine = (value: string): string => value.replace(CONTROL, ' ').replace(/\s+/gu, ' ').trim();

/** Checks and cleans the form's fields; every problem is named by its field. */
export function parseSupportMessage(
  input: unknown,
): { ok: true; value: SupportMessage } | { ok: false; problems: SupportMessageProblem[] } {
  const record =
    typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {};
  const problems: SupportMessageProblem[] = [];
  const field = (path: string, max: number, required = true, min = 1): string | null => {
    const raw = record[path];
    if (raw === undefined || raw === null || raw === '') {
      if (required) problems.push({ path, code: 'required' });
      return null;
    }
    if (typeof raw !== 'string') {
      problems.push({ path, code: 'type' });
      return null;
    }
    const value = path === 'message' ? cleanMessage(raw) : oneLine(raw);
    if (value.length === 0) {
      if (required) problems.push({ path, code: 'required' });
      return null;
    }
    if (value.length < min || value.length > max) {
      problems.push({ path, code: 'length' });
      return null;
    }
    return value;
  };
  const name = field('name', SUPPORT_MESSAGE_LIMITS.name);
  const email = field('email', SUPPORT_MESSAGE_LIMITS.email);
  if (email !== null && !EMAIL.test(email)) problems.push({ path: 'email', code: 'format' });
  const orderReference = field('orderReference', SUPPORT_MESSAGE_LIMITS.orderReference, false);
  if (orderReference !== null && !ORDER_REFERENCE.test(orderReference)) {
    problems.push({ path: 'orderReference', code: 'format' });
  }
  const topicRaw = record['topic'];
  const topic = SUPPORT_TOPICS.find((entry) => entry === topicRaw) ?? null;
  if (topicRaw === undefined || topicRaw === null || topicRaw === '') {
    problems.push({ path: 'topic', code: 'required' });
  } else if (topic === null) {
    problems.push({ path: 'topic', code: 'enum' });
  }
  const message = field(
    'message',
    SUPPORT_MESSAGE_LIMITS.messageMax,
    true,
    SUPPORT_MESSAGE_LIMITS.messageMin,
  );
  if (
    problems.length > 0 ||
    name === null ||
    email === null ||
    topic === null ||
    message === null
  ) {
    return { ok: false, problems };
  }
  return { ok: true, value: { name, email, orderReference, topic, message } };
}

export interface SupportMessageMail {
  readonly subject: string;
  readonly text: string;
}

/** The mail to the support team (family `account`). */
export function supportMessageMail(message: SupportMessage): SupportMessageMail {
  const topic = TOPIC_LABEL[message.topic];
  const subject =
    message.orderReference === null
      ? `Contact form: ${topic}`
      : `Contact form: ${topic}, order ${message.orderReference}`;
  return {
    subject,
    text: [
      'New message from the contact form',
      '',
      'A shopper sent this message from the Contact support page. Reply to them at the email address below.',
      '',
      `Name: ${message.name}`,
      `Email: ${message.email}`,
      `Order number: ${message.orderReference ?? 'Not given'}`,
      `Topic: ${topic}`,
      '',
      'Message:',
      message.message,
      '',
    ].join('\n'),
  };
}
