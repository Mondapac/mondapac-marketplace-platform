/* global document, window */
// The browser's part of the local Stripe stand-in: it takes the place of Stripe.js with the few calls the
// buyer site makes (apps/web/src/checkout/stripe-card.ts). It knows Stripe's published test cards only;
// any other number is refused here, on the page, and no digit is ever sent anywhere.
(() => {
  const SERVER = new URL(document.currentScript.src).origin;
  const NUMBERS = {
    4242424242424242: 'visa',
    5555555555554444: 'mastercard',
    378282246310005: 'amex',
    4000002500003155: 'bankCheck',
    4000000000000002: 'declined',
  };
  const EXAMPLES = [
    ['4242 4242 4242 4242', 'Paid'],
    ['4000 0025 0000 3155', 'Bank check'],
    ['4000 0000 0000 0002', 'Declined'],
  ];
  const CARD_NOTE = [
    'Stand-in, not Stripe. Never type a real card: only the test cards below work.',
    'نمونه آزمایشی است، Stripe واقعی نیست. شماره کارت واقعی ننویسید.',
  ];
  const BANK_NOTE = [
    'Stand-in, not a bank and not Stripe.',
    'نمونه آزمایشی است، بانک یا Stripe واقعی نیست.',
  ];

  /** An element with inline styles: the page's policy allows no stylesheet from here. */
  const make = (tag, style = '', text = '', props = {}) => {
    const node = Object.assign(document.createElement(tag), props);
    node.style.cssText = style;
    if (text !== '') node.textContent = text;
    return node;
  };
  const note = ([english, persian]) => {
    const box = make(
      'div',
      'border:2px dashed #b45309;background:#fffbeb;color:#78350f;border-radius:10px;padding:10px 14px;font-size:14px;line-height:1.6',
    );
    box.append(
      make('div', 'font-weight:600', english),
      make('div', '', persian, { dir: 'rtl', lang: 'fa' }),
    );
    return box;
  };
  const BUTTON =
    'font:inherit;font-size:14px;padding:8px 14px;border-radius:8px;border:1px solid #b8c4ce;background:#fff;color:#1f2933;cursor:pointer';

  const ask = async (path, body) => {
    const answer = await fetch(`${SERVER}/browser/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const given = await answer.json();
    if (!answer.ok) throw new Error(given.error?.message ?? 'The stand-in did not answer');
    return given;
  };

  function cardFields() {
    const handlers = { ready: [], change: [], loaderror: [] };
    const root = make('div', 'display:grid;gap:12px');
    const fields = {};
    const field = (name, label, placeholder, maxLength) => {
      const box = make('label', 'display:grid;gap:4px;font-size:14px', label);
      fields[name] = make(
        'input',
        'font:inherit;font-size:16px;padding:10px 12px;border:1px solid #b8c4ce;border-radius:10px;min-width:0;background:#fff;color:#1f2933',
        '',
        {
          placeholder,
          maxLength,
          inputMode: 'numeric',
          autocomplete: 'off',
          name: `standin-${name}`,
        },
      );
      box.append(fields[name]);
      return box;
    };
    const problem = make('div', 'color:#b42318;font-size:14px', '', { role: 'alert' });
    const examples = make('div', 'display:flex;flex-wrap:wrap;gap:8px');
    for (const [number, label] of EXAMPLES) {
      const button = make('button', BUTTON, `${label}: ${number}`, { type: 'button' });
      button.addEventListener('click', () => {
        fields.number.value = number;
        fields.expiry.value = '12 / 34';
        fields.code.value = '123';
        problem.textContent = '';
      });
      examples.append(button);
    }
    const row = make('div', 'display:grid;grid-template-columns:1fr 1fr;gap:12px');
    row.append(
      field('expiry', 'Expiry date', 'MM / YY', 7),
      field('code', 'Security code', '123', 4),
    );
    root.append(
      note(CARD_NOTE),
      field('number', 'Card number', '4242 4242 4242 4242', 23),
      row,
      problem,
      examples,
    );

    const chosen = () => {
      const number = fields.number.value.replace(/\D/g, '');
      const card = Object.hasOwn(NUMBERS, number) ? NUMBERS[number] : null;
      if (card === null) return { problem: 'Use one of the test cards below.', at: 'number' };
      const [, month, year] = /^(\d{2})\D*(\d{2})$/.exec(fields.expiry.value.trim()) ?? [];
      const past = new Date(2000 + Number(year), Number(month), 1) <= new Date();
      if (month === undefined || Number(month) < 1 || Number(month) > 12 || past)
        return { problem: 'Type any future expiry date, for example 12 / 34.', at: 'expiry' };
      if (!/^\d{3,4}$/.test(fields.code.value.trim()))
        return { problem: 'Type any three digits as the security code.', at: 'code' };
      return { card };
    };
    return {
      chosen,
      check() {
        const found = chosen();
        problem.textContent = found.problem ?? '';
        if (found.at) fields[found.at].focus();
        return found;
      },
      element: {
        mount(target) {
          target.replaceChildren(root);
          setTimeout(() => handlers.ready.forEach((run) => run()), 0);
        },
        destroy: () => root.remove(),
        focus: () => fields.number.focus(),
        on: (event, run) => handlers[event]?.push(run),
      },
    };
  }

  /** The page of the buyer's bank: complete or fail, as Stripe's own test page asks. */
  function bankCheck() {
    return new Promise((done) => {
      const dialog = make(
        'dialog',
        'border:0;border-radius:14px;padding:24px;max-width:440px;color:#1f2933;background:#fff',
      );
      dialog.setAttribute('aria-label', 'Bank check');
      const buttons = make('div', 'display:flex;gap:12px;margin-top:16px');
      const finish = (passed) => {
        dialog.remove();
        done(passed);
      };
      const choice = (label, passed) => {
        const button = make('button', BUTTON, label, { type: 'button' });
        button.addEventListener('click', () => finish(passed));
        return button;
      };
      buttons.append(choice('Complete', true), choice('Fail', false));
      dialog.append(
        note(BANK_NOTE),
        make(
          'p',
          'margin:16px 0 0',
          'Here the buyer confirms the payment with their bank (3-D Secure).',
        ),
        buttons,
      );
      dialog.addEventListener('cancel', () => finish(false));
      document.body.append(dialog);
      dialog.showModal();
    });
  }

  window.Stripe = () => {
    let current = null;
    const elements = {
      create() {
        current = cardFields();
        return current.element;
      },
      update: () => undefined,
      submit: async () => (current.check().card ? {} : { error: { type: 'validation_error' } }),
    };
    return {
      elements: () => elements,
      async createConfirmationToken() {
        const { card } = current.chosen();
        if (!card) return { error: { type: 'validation_error' } };
        return { confirmationToken: await ask('token', { card }) };
      },
      async handleNextAction({ clientSecret }) {
        const passed = await bankCheck();
        const { status } = await ask('bank-check', { clientSecret, passed });
        return passed
          ? { paymentIntent: { status } }
          : {
              error: {
                type: 'invalid_request_error',
                code: 'payment_intent_authentication_failure',
              },
            };
      },
    };
  };
})();
