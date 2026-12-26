// The mails of `certification` to sellers as typed parts (email texts plan PR 2.4). Data only, as `parts/`.
//
// Certificate words follow the claim rules (ADR-0019): what a certificate is, what it counts for, until
// when, and what the seller's offers show come from the platform, never from a person or a model. So the
// subject, the heading, the decision and its consequence are locked in all nine. Open is only the
// sentence that says where the seller goes next, when no rule or promise stands in it; six of
// them have no such sentence. Their paragraphs are fixed too (mail-registry.ts): an added one could say
// what the locked ones do not.
//
// Slots: `type` is the code of the certificate type; the dates are the seller's local dates. No mail has a
// certificate number, a file, the reviewer's own words or the issuer's name a seller typed.
import type { MailTexts, TextPart } from '../mail-parts';
import {
  account,
  beside,
  condition,
  heading,
  kept,
  nextStep,
  paragraph,
  reason,
  subject,
  type Slots,
} from './common';

/** Both say the result, in the same words. */
const title = (text: string, slots?: Slots): readonly TextPart[] => [
  condition(subject(text, slots)),
  condition(heading(text, slots)),
];
const decision = (text: string, ...slots: readonly string[]): TextPart =>
  condition(paragraph('decision', 'What was decided', text, kept('type', ...slots)));
const badge = (text: string): TextPart =>
  condition(paragraph('badge', 'What the offers show', text, kept('type')));
const lockedNextStep = (text: string): TextPart => condition(nextStep(text));

const TYPE = { type: 'organic' };
const REASON = { ...TYPE, reason: 'The scan is not readable' };

export const MAIL_PARTS = {
  'certification.decision.approved': account(
    [
      ...title('Your certificate was approved'),
      decision('Your {type} certificate was reviewed and approved.'),
      // Open, it could say that the offers show the badge now: an approval alone does not do that, and the
      // content rules cannot tell.
      lockedNextStep(
        'Open your seller panel to see its status and the date by which it needs renewing.',
      ),
    ],
    TYPE,
  ),
  'certification.decision.changes-requested': account(
    [
      ...title('Changes are needed on your certificate'),
      decision('We reviewed your {type} certificate and need you to change something.'),
      reason,
      nextStep('Open your seller panel, correct the certificate and submit it again.'),
    ],
    REASON,
  ),
  'certification.decision.declined': account(
    [
      ...title('Your certificate was not accepted'),
      decision('We reviewed your {type} certificate and could not accept it.'),
      reason,
      nextStep('You can add a new certificate in your seller panel.'),
    ],
    REASON,
  ),
  'certification.decision.revoked': account(
    [
      ...title('Your certificate was revoked'),
      decision('Your {type} certificate has been revoked and no longer counts.'),
      reason,
      badge('Your offers no longer show the {type} certification.'),
      beside(
        lockedNextStep(
          'You can add a new certificate in your seller panel; the certification comes back once it is approved.',
        ),
      ),
    ],
    REASON,
  ),
  'certification.issuer-request.issuer-added': account(
    [
      ...title('The issuer you asked about is now listed'),
      decision(
        'We checked your request for a missing {type} issuer and added the issuer to the list.',
      ),
      // The only words here that say the certificate is not approved yet.
      lockedNextStep(
        'Open your seller panel, choose the issuer in your certificate and submit it for review.',
      ),
    ],
    TYPE,
  ),
  'certification.issuer-request.not-accepted': account(
    [
      ...title('We could not add the issuer you asked about'),
      decision(
        'We checked your request for a missing {type} issuer and could not add it to the list.',
      ),
      reason,
      nextStep('You can choose another listed issuer in your seller panel, or contact support.'),
    ],
    { ...TYPE, reason: 'We could not confirm this issuer' },
  ),
  'certification.issuer-derecognised': account(
    [
      ...title('Your certificate no longer counts'),
      decision(
        'We no longer recognise {issuer} as an issuer of {type} certificates. Your {type} certificate from this issuer stopped counting at once.',
        'issuer',
      ),
      badge('Your offers no longer show the {type} certification.'),
      beside(
        lockedNextStep(
          'To show it again, add a certificate from an issuer we recognise in your seller panel and submit it for review.',
        ),
      ),
    ],
    { ...TYPE, issuer: 'Example Certifiers' },
  ),
  // `submitWhen` is an English phrase ("by 2026-12-17", or "now" once that day has come).
  'certification.expiry.warning': account(
    [
      ...title('Your certificate expires on {expiryDate}', kept('expiryDate')),
      condition(
        paragraph(
          'validity',
          'Until when it counts',
          'Your {type} certificate is valid until the end of {expiryDate}, your local time.',
          kept('type', 'expiryDate'),
        ),
      ),
      badge(
        'After that, your offers can no longer show the {type} certification, and offers that rely on it cannot be bought with it, until a renewed certificate is approved.',
      ),
      condition(
        paragraph(
          'submit-by',
          'When to submit the renewal',
          'Please submit your renewed certificate {submitWhen}, so it can be reviewed before it expires.',
          kept('submitWhen'),
        ),
      ),
      // Open, it could say that nobody has to renew: no list of words knows every way to say that.
      lockedNextStep('Open your seller panel to renew it.'),
    ],
    { ...TYPE, expiryDate: '2026-12-31', submitWhen: 'by 2026-12-17' },
  ),
  'certification.expiry.expired': account(
    [
      ...title('Your certificate has expired'),
      condition(
        paragraph(
          'validity',
          'Until when it counted',
          'Your {type} certificate expired at the end of {expiryDate}, your local time.',
          kept('type', 'expiryDate'),
        ),
      ),
      badge('Your offers no longer show the {type} certification.'),
      beside(
        lockedNextStep(
          'Submit a renewed certificate in your seller panel; the certification comes back once it is approved.',
        ),
      ),
    ],
    { ...TYPE, expiryDate: '2026-11-30' },
  ),
} as const satisfies Readonly<Record<string, MailTexts>>;
