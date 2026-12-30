import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MAIL_KEY_MOVES } from './body-carry-over';
import { partKey } from './compose-mail';
import { TYPED_MAILS, type TypedMailId } from './mail-registry';

// The Persian bodies as the store has them under the old keys (`old`).
const { old } = JSON.parse(
  readFileSync(join(__dirname, '../../../../test/fixtures/buyer-mail-bodies-fa.json'), 'utf8'),
) as { old: Record<string, string> };

/**
 * The fingerprints of the bodies in the code before the parts (main ce6a9f47; the last six main 06508c17). A change of a part's
 * English must not change them: then no translation in an environment that syncs later is carried.
 */
const OLD_FINGERPRINTS = {
  'cart-reminder-first': '2b60e399243f',
  'cart-reminder-second': '95dab6deccbc',
  'item-unavailable-refund': 'acb9a2ccb0c1',
  'order-accepted': '76ca9925da6a',
  'order-cancelled': 'ce9b8a5df89f',
  'order-confirmation': '1eeac9fc1748',
  'order-confirmation-accepted': '63c8af857ad1',
  'order-confirmation-awaiting': '30ac07a6eea2',
  'order-ready': 'b842b1c9b5c6',
  'order-ready-pickup': '469a3f9c2ec8',
  'order-refunded': '9053e9a1c7fe',
  'order-shipped': 'ee9e98eeaa56',
  'part-cancelled-by-customer': '36e048a3c3e9',
  'part-expired': '05dcd1f7d7e1',
  'part-not-collected': '08bd24b49ef0',
  'part-not-ready': '66b576377bb7',
  'part-rejected': '46b2b3e85ca4',
  'review-request-first': '8815a2c71751',
  'review-request-second': 'aba325ddc523',
  welcome: '85691dcab626',
  'welcome-offer': 'c811c53c8ac0',
  'coupon-ending': 'fb03ad301a5d',
  'coupons-ending': '39c864c3cb9b',
  'win-back': 'f9b061afd175',
  'points-change': '6c9308a755d4',
};

const moveOf = (id: string) => {
  const move = MAIL_KEY_MOVES.find(({ from }) => from === `notifications.${id}.body`);
  if (move === undefined) throw new Error(`no move for ${id}`);
  return move;
};
const piecesOf = (id: string, text: string): Record<string, string> | null => {
  const pieces = moveOf(id).split(text);
  return (
    pieces &&
    Object.fromEntries(
      [...pieces].map(([key, own]) => [key.slice(`notifications.${id}.`.length), own]),
    )
  );
};

/** Two parts stood in one line, English words of the code, or a part added since: nothing to cut there. */
const LEFT_OUT: Readonly<Record<string, readonly string[]>> = {
  'order-confirmation': ['not-a-tax-invoice'],
  'order-confirmation-accepted': ['not-a-tax-invoice'],
  'order-confirmation-awaiting': ['not-a-tax-invoice'],
  'order-shipped': ['tracking-number', 'tracking-link'],
  'order-ready-pickup': ['how-to-collect', 'safety', 'collect-by'],
  'welcome-offer': ['opening', 'how-it-works'],
  ...Object.fromEntries(
    ['cancelled-by-customer', 'expired', 'not-collected', 'not-ready', 'rejected'].map((name) => [
      `part-${name}`,
      ['refund-note', 'other-sellers'],
    ]),
  ),
};

describe('the move of the mail translations to the keys of the parts', () => {
  it('knows exactly the English that each mail had', () => {
    expect(
      Object.fromEntries(
        MAIL_KEY_MOVES.map(({ from, fingerprint }) => [
          from.replace(/^notifications\.|\.body$/gu, ''),
          fingerprint,
        ]),
      ),
    ).toEqual(OLD_FINGERPRINTS);
  });

  it.each(Object.keys(OLD_FINGERPRINTS))('cuts a translation of %s into its parts', (id) => {
    const move = moveOf(id);
    const mailId = `notifications.${id}` as TypedMailId;
    const all = TYPED_MAILS[mailId].parts
      .filter(({ type }) => type !== 'subject')
      .map((part) => partKey(mailId, part));
    expect(move.into).toEqual(all);
    const left = (LEFT_OUT[id] ?? []).map((part) => `${mailId}.${part}`);
    const pieces = move.split(old[move.from]!)!;
    expect([...pieces.keys()].sort()).toEqual(all.filter((key) => !left.includes(key)).sort());
    // Labels lose the value and the colon; no slot of a value goes into a text.
    for (const [key, text] of pieces) {
      expect(text).not.toContain('\n');
      // The one text that has a colon of its own: the platform's rows stand under it.
      const own = key === 'notifications.points-change.opening';
      expect([key, text.endsWith(':')]).toEqual([key, own]);
      expect([key, text]).toEqual([key, expect.not.stringMatching(/\{(reference|orderUrl)\}/u)]);
    }
  });

  it('cuts the labels, the button and its note', () => {
    expect(piecesOf('order-shipped', old['notifications.order-shipped.body']!)).toEqual({
      heading: 'ارسال شد',
      opening: 'خبر خوب: یک فروشنده بخشی از سفارش شما را ارسال کرده است.',
      reference: 'مرجع سفارش',
      carrier: 'شرکت حمل',
      button: 'مشاهدهٔ سفارش',
      'button-note': 'از شما خواسته می‌شود وارد شوید',
    });
  });

  const SHIPPED = (carrier: string, button: string) =>
    `頭\n\n開\n\n番号：{reference}\n${carrier}\n\n${button}\n{orderUrl}`;

  it('reads full-width colons and brackets, and Windows line ends', () => {
    const text = SHIPPED('会社：{carrier}{tracking}', '見る（ログイン）：').replace(/\n/gu, '\r\n');
    expect(piecesOf('order-shipped', text)).toEqual({
      heading: '頭',
      opening: '開',
      reference: '番号',
      carrier: '会社',
      button: '見る',
      'button-note': 'ログイン',
    });
  });

  it('leaves out only the part whose own line is not built like the English', () => {
    const pieces = piecesOf('order-shipped', SHIPPED('{carrier} 会社 {tracking}', '見る：'));
    expect(pieces).toEqual({ heading: '頭', opening: '開', reference: '番号' });
  });

  it.each([
    ['a paragraph less', (text: string) => text.replace(/^[^\n]+\n\n/u, '')],
    ['a paragraph more', (text: string) => `${text}\nP.S.`.replace('\nP.S.', '\n\nP.S.')],
    ['a line more in a paragraph', (text: string) => text.replace('\n\n', '\nx\n\n')],
    ['no text', () => ''],
  ])('cuts nothing from a translation with %s', (_name, change) => {
    for (const id of Object.keys(OLD_FINGERPRINTS)) {
      expect(moveOf(id).split(change(old[`notifications.${id}.body`]!))).toBeNull();
    }
  });
});
