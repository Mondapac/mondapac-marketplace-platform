// The account mails of sellers, admins and agents as typed parts (email texts plan PR 2.1). Data only, as
// `parts/`. These mails are in English (owner decision), so this folder is apart from `parts/`: the
// manifest generator does not read it, and its texts are not on the translations page. Only a Market with
// another default language has them in its `identity` catalogue.
//
// What may be edited follows the customer's account mails: only a sentence that helps the reader. Locked
// are the subject, the heading, the button, what happened or will happen, what to do with the link, how
// long it works, what we promise or decide, and "if this wasn't you". The six security mails of admins
// may only be viewed, and everything in them is locked as well.
import type { MailPart, MailTexts, TextPart } from '../mail-parts';
import {
  beside,
  button,
  codeMail,
  EXPIRY,
  fixed,
  footer,
  heading,
  ignore,
  notYou,
  subject,
  TIME,
} from '../parts/account-mails';

/** A sentence that only helps the reader: the one kind that may be edited. */
const help = (text: string): TextPart => ({
  id: 'help',
  type: 'paragraph',
  name: 'Explanation',
  text,
  lock: null,
});
/** What we decided, promise or ask before a seller can sell. */
const terms = (id: string, name: string, text: string): TextPart => ({
  ...fixed(id, name, text),
  lock: 'condition',
});
const event = (text: string): TextPart => terms('event', 'What happened', text);
/** One of the next steps, "Label: what to do", shown as a row. */
const step = (id: string, name: string, text: string): TextPart => ({
  ...terms(id, name, text),
  type: 'row',
});
const nextLine = (part: TextPart): TextPart => ({ ...part, gap: 'line' });
/** The words of the admin who decided. Never in a subject: only this part has the slot. */
const reason: TextPart = {
  ...beside(fixed('reason', 'Reason of the admin', 'The reason from Mondapac: {reason}', 'reason')),
  lock: 'data',
};
const instruction = (text: string): TextPart =>
  fixed('body', 'What to do, and how long the link works', `${text} ${EXPIRY}`, 'duration');
const invitation = (text: string): TextPart =>
  fixed(
    'body',
    'What to do, and how long the link works',
    `${text} The invitation works for {duration} and only once.`,
    'duration',
  );
const changedAt = (text: string): TextPart => fixed('body', 'What happened', text, 'time');
/** A warning inside the text of a change, before the line that every such mail ends with. */
const warning = (text: string): TextPart => ({
  ...beside(fixed('warning', 'If this was not you', text)),
  type: 'security',
});

const accountLine = (population: 'seller' | 'admin' | 'agent', text: string): TextPart => ({
  id: 'account-line',
  key: `identity.mail.common.account-line.${population}`,
  type: 'small-print',
  name: 'Which account',
  text,
  lock: 'shared',
});
const SELLER_LINE = accountLine(
  'seller',
  'This email is about your seller account. A customer account with the same email is separate.',
);
const ADMIN_LINE = accountLine('admin', 'This email is about your Mondapac admin account.');
const AGENT_LINE = accountLine('agent', 'This email is about your Mondapac agent account.');

type Samples = MailTexts['samples'];
const mail =
  (...end: readonly TextPart[]) =>
  (
    title: { readonly subject: string; readonly heading: string },
    samples: Samples,
    ...content: readonly MailPart[]
  ): MailTexts => ({
    family: 'account',
    parts: [subject(title.subject), heading(title.heading), ...content, ...end, footer],
    samples,
  });
/** The reader asked for it, or somebody else did. */
const sellerRequest = mail(SELLER_LINE, ignore);
const adminRequest = mail(ADMIN_LINE, ignore);
const agentRequest = mail(AGENT_LINE, ignore);
/** Something about the sign-in changed. */
const sellerAlert = mail(SELLER_LINE, notYou);
const adminAlert = mail(ADMIN_LINE, notYou);
/** Nobody asked for it, so there is nothing to ignore. */
const sellerNotice = mail(SELLER_LINE);
const adminNotice = mail(ADMIN_LINE);

const SELLER_PANEL = 'https://seller.mondapac.com.au';
const ADMIN_PANEL = 'https://admin.mondapac.com.au';
const AGENT_PANEL = 'https://agent.mondapac.com.au';
const linkTo = (page: string, duration: string): Samples => ({ url: `${page}#sample`, duration });
const SIGN_IN: Samples = { url: `${SELLER_PANEL}/sign-in` };
const AT: Samples = { time: TIME };
const REASON: Samples = { reason: 'The business number does not match the business name.' };

const SIGN_UP_CODE = codeMail({
  subject: 'Your Mondapac seller sign-up code',
  heading: 'Confirm your email',
  instruction: 'Enter this code on the Mondapac page where you are creating your seller account:',
  limits:
    'The code works for {duration} and only in the browser you started in. It was requested on {time}.',
});

export const MAIL_PARTS = {
  // ---- sellers ----
  'identity.mail.confirm-email.seller': sellerRequest(
    {
      subject: 'Confirm your email for your Mondapac seller account',
      heading: 'Confirm your email',
    },
    linkTo(`${SELLER_PANEL}/confirm-email`, '24 hours'),
    instruction(
      'Open the link below and enter your password to confirm your email and sign in to your seller account.',
    ),
    button('Confirm email'),
  ),
  // Nobody has an account yet, so the family is not `security`, as with the mail that confirms the email.
  'identity.mail.seller-sign-up-code.seller': {
    ...SIGN_UP_CODE,
    family: 'account',
    parts: [...SIGN_UP_CODE.parts, SELLER_LINE, ignore, footer],
  },
  'identity.mail.existing-account.seller': sellerRequest(
    {
      subject: 'You already have a Mondapac seller account',
      heading: 'You already have an account',
    },
    SIGN_IN,
    fixed(
      'event',
      'What happened',
      'Someone tried to create a Mondapac seller account with this email. You already have one, so nothing was changed.',
    ),
    beside(help('If you forgot your password, you can reset it on the sign-in page.')),
    button('Sign in'),
  ),
  'identity.mail.reset-password.seller': sellerRequest(
    {
      subject: 'Reset the password for your Mondapac seller account',
      heading: 'Reset your password',
    },
    linkTo(`${SELLER_PANEL}/reset-password`, '1 hour'),
    instruction('Open the link below to choose a new password for your seller account.'),
    beside(
      fixed('sessions', 'What will happen', 'Choosing a new password signs you out everywhere.'),
    ),
    button('Choose a new password'),
  ),
  'identity.mail.password-changed.seller': sellerAlert(
    {
      subject: 'The password for your Mondapac seller account was changed',
      heading: 'Your password was changed',
    },
    AT,
    changedAt(
      'The password for your seller account was changed on {time}. Your other open sessions have been signed out.',
    ),
  ),
  'identity.mail.other-sessions-signed-out.seller': sellerAlert(
    {
      subject: 'Your other Mondapac seller sessions were signed out',
      heading: 'Your other devices were signed out',
    },
    AT,
    changedAt(
      'Every other device signed in to your seller account was signed out on {time}. The device that did this stays signed in.',
    ),
  ),
  'identity.mail.confirm-second-factor-reset.seller': sellerRequest(
    {
      subject: 'Confirm turning off two-step sign-in on your Mondapac seller account',
      heading: 'Confirm the reset of two-step sign-in',
    },
    linkTo(`${SELLER_PANEL}/confirm-two-step-reset`, '24 hours'),
    instruction(
      'Mondapac support started turning off two-step sign-in on your seller account. Nothing changes until you confirm. If you confirm, two-step sign-in is turned off, every session ends and you sign in with your password alone until you set it up again. Open the link below to confirm.',
    ),
    button('Turn off two-step sign-in'),
  ),
  'identity.mail.invitation.seller': sellerRequest(
    {
      subject: 'You are invited to sell on Mondapac',
      heading: 'Your seller account invitation',
    },
    linkTo(`${SELLER_PANEL}/accept-invitation`, '72 hours'),
    invitation(
      'Mondapac has created a seller account for you. Open the link below to choose your password.',
    ),
    button('Accept the invitation'),
  ),
  'identity.mail.staff-invitation.seller': sellerRequest(
    {
      subject: 'You are invited to join a team on Mondapac',
      heading: 'Your team invitation',
    },
    linkTo(`${SELLER_PANEL}/accept-invitation`, '72 hours'),
    invitation(
      "You have been invited to join a seller's team on Mondapac. Open the link below to choose your name and password.",
    ),
    button('Accept the invitation'),
  ),
  'identity.mail.seller-approved.seller': sellerNotice(
    { subject: 'Your Mondapac store is approved', heading: 'Your store is approved' },
    SIGN_IN,
    event('You can now start selling on Mondapac.'),
    beside(help('Begin with these three steps. Your seller panel shows the full list.')),
    step('product', 'Step: first product', 'First product: Add it and submit it'),
    nextLine(step('bank', 'Step: bank account', 'Bank account: Connect it to get paid')),
    nextLine(step('pickup', 'Step: pickup address', "Pickup address: Check it's right")),
    terms(
      'offers',
      'What a new product still needs',
      "A new product needs one more step from you. After we approve it, you'll see a notification in your seller panel, not an email. Come back then and submit its offer. We don't submit it for you. We may check the offer before it goes on sale.",
    ),
    button('Get ready to sell'),
  ),
  'identity.mail.seller-rejected.seller': sellerNotice(
    {
      subject: 'Your Mondapac seller application needs changes',
      heading: 'Your application needs changes',
    },
    { ...SIGN_IN, ...REASON },
    event("We've reviewed your seller application and it needs changes before it can be approved."),
    beside(
      help(
        'Sign in to see the status of your application, or contact Mondapac support if you have questions.',
      ),
    ),
    reason,
    button('Sign in'),
  ),
  'identity.mail.seller-suspended.seller': sellerNotice(
    {
      subject: 'Your Mondapac seller account is suspended',
      heading: 'Your seller account is suspended',
    },
    REASON,
    event(
      'Mondapac has suspended your seller account. While it is suspended, no one on your team can sign in to the seller panel.',
    ),
    beside(help('If you have questions, contact Mondapac support.')),
    reason,
  ),
  'identity.mail.seller-reinstated.seller': sellerNotice(
    {
      subject: 'Your Mondapac seller account is active again',
      heading: 'Your seller account is active again',
    },
    SIGN_IN,
    terms(
      'body',
      'What happened',
      'Mondapac has lifted the suspension of your seller account. You and your team can sign in to the seller panel again.',
    ),
    button('Sign in'),
  ),
  'identity.mail.seller-reapply-allowed.seller': sellerNotice(
    {
      subject: 'You can submit your Mondapac seller application again',
      heading: 'You can submit your application again',
    },
    SIGN_IN,
    event('Mondapac has given you one more chance to submit your seller application.'),
    beside(
      help(
        'Sign in to your seller panel and read the reason we gave last time. Update your details, then submit the application again.',
      ),
    ),
    button('Sign in'),
  ),
  // ---- agents ----
  'identity.mail.invitation.agent': agentRequest(
    {
      subject: 'You are invited to become a Mondapac agent',
      heading: 'Your agent invitation',
    },
    linkTo(`${AGENT_PANEL}/accept-invitation`, '72 hours'),
    invitation(
      'You have been invited to join Mondapac as an agent. Open the link below and enter the join code that Mondapac gave you separately. You will then choose your name and password, add your business number and set up your authenticator app.',
    ),
    button('Accept the invitation'),
  ),
  // ---- admins ----
  'identity.mail.reset-password.admin': adminRequest(
    {
      subject: 'Reset the password for your Mondapac admin account',
      heading: 'Reset your password',
    },
    linkTo(`${ADMIN_PANEL}/reset-password`, '1 hour'),
    instruction('Open the link below to choose a new password for your admin account.'),
    beside(
      fixed(
        'sessions',
        'What will happen',
        'Choosing a new password signs you out everywhere. You will still need your authenticator app to sign in.',
      ),
    ),
    button('Choose a new password'),
  ),
  'identity.mail.password-changed.admin': adminAlert(
    {
      subject: 'The password for your Mondapac admin account was changed',
      heading: 'Your password was changed',
    },
    AT,
    changedAt(
      'The password for your admin account was changed on {time}. Your other open sessions have been signed out.',
    ),
  ),
  'identity.mail.other-sessions-signed-out.admin': adminAlert(
    {
      subject: 'Your other Mondapac admin sessions were signed out',
      heading: 'Your other devices were signed out',
    },
    AT,
    changedAt(
      'Every other device signed in to your admin account was signed out on {time}. The device that did this stays signed in.',
    ),
  ),
  'identity.mail.enrol-second-factor.admin': adminRequest(
    {
      subject: 'Set up two-step sign-in for your Mondapac admin account',
      heading: 'Set up two-step sign-in',
    },
    linkTo(`${ADMIN_PANEL}/set-up-two-step`, '24 hours'),
    instruction(
      'Your admin account needs an authenticator app before you can sign in. Open the link below, enter your password and add the account to your app.',
    ),
    button('Set up two-step sign-in'),
  ),
  'identity.mail.invitation.admin': adminRequest(
    { subject: 'You are invited to administer Mondapac', heading: 'Your admin invitation' },
    linkTo(`${ADMIN_PANEL}/accept-invitation`, '72 hours'),
    invitation(
      'You have been invited to create a Mondapac admin account. Open the link below to choose your name and password and set up your authenticator app.',
    ),
    button('Accept the invitation'),
  ),
  'identity.mail.reviewer-notice.admin': adminNotice(
    {
      subject: 'A seller application is waiting for review',
      heading: 'A seller application is waiting for review',
    },
    { url: `${ADMIN_PANEL}/sellers/awaiting-review` },
    event('A seller has submitted an application for review.'),
    beside(help('Open the review queue to see the applications waiting for a decision.')),
    button('Open the review queue'),
  ),
} as const satisfies Readonly<Record<string, MailTexts>>;

const WELCOME = {
  subject: 'Welcome to Mondapac: your seller account',
  heading: 'Welcome to Mondapac',
};
const SELLER_FACTOR = {
  subject: 'Two-step sign-in changed on your Mondapac seller account',
  heading: 'Your two-step sign-in changed',
};
const ADMIN_FACTOR = {
  subject: 'Two-step sign-in changed on your Mondapac admin account',
  heading: 'Your two-step sign-in changed',
};

/** The mails that say something else in each of their states, by mail and state id. */
export const STATE_PARTS = {
  'identity.mail.welcome.seller': {
    approval: sellerRequest(
      WELCOME,
      SIGN_IN,
      event('Your email is confirmed and your seller account is open.'),
      beside(
        help(
          'Sign in to tell us about your business and your shop, then submit your application for review.',
        ),
      ),
      beside(
        terms(
          'review',
          'When we review, and what we keep',
          "We start our review after you submit it. You can't sell until we approve it. Each step you save is kept, so you can stop and finish later.",
        ),
      ),
      button('Continue your application'),
    ),
    'no-approval': sellerRequest(
      WELCOME,
      SIGN_IN,
      event('Your email is confirmed and your seller account is ready.'),
      beside(help('Sign in to go to your seller panel.')),
      button('View your account'),
    ),
  },
  'identity.mail.second-factor-changed.seller': {
    replaced: sellerAlert(
      SELLER_FACTOR,
      AT,
      changedAt(
        'Your seller account was moved to a new authenticator app on {time}. Your other open sessions have been signed out.',
      ),
    ),
    reset: sellerAlert(
      SELLER_FACTOR,
      AT,
      changedAt(
        'Two-step sign-in was turned off for your seller account on {time}. Your other open sessions have been signed out.',
      ),
      warning('If this was not you, change your password now and contact us.'),
    ),
    locked: sellerAlert(
      SELLER_FACTOR,
      AT,
      changedAt(
        'Too many wrong codes were entered for your seller account. On {time} two-step sign-in was locked for a while; it unlocks by itself.',
      ),
      warning('If this was not you, change your password.'),
    ),
  },
  'identity.mail.second-factor-changed.admin': {
    replaced: adminAlert(
      ADMIN_FACTOR,
      AT,
      changedAt(
        'Your admin account was moved to a new authenticator app on {time}. Your other open sessions have been signed out.',
      ),
    ),
    reset: adminAlert(
      ADMIN_FACTOR,
      AT,
      changedAt(
        'Two-step sign-in was reset for your admin account on {time}. Every session has been signed out. The next time you sign in you will be asked to set up an authenticator app again.',
      ),
    ),
    locked: adminAlert(
      ADMIN_FACTOR,
      AT,
      changedAt(
        'Too many wrong codes were entered for your admin account. On {time} two-step sign-in was locked for a while; it unlocks by itself.',
      ),
    ),
  },
} as const satisfies Readonly<Record<string, Readonly<Record<string, MailTexts>>>>;
