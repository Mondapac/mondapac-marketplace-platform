import {
  mailDefinition,
  MAILS_WITH_PARTS,
  mailTextsOf,
} from '../../../platform/mail/texts/mail-registry';
import { checkEditedText } from '../../../platform/mail/texts/edited-text';
import { NO_EDITED_TEXTS } from '../../../platform/mail/texts/mail-texts-in-force';
import {
  certificateDecisionMail,
  expiryWarningMail,
  issuerDerecognisedMail,
  issuerRequestMail,
} from './seller-mails';

// What the values of each mail are, and what nobody may reword. That the words and the layout did not
// change is pinned in test/seller-mail-parts.spec.ts.

const NONE = NO_EDITED_TEXTS;
const CERTIFICATES = MAILS_WITH_PARTS.filter((id) => id.startsWith('certification.'));
const partsOf = (id: (typeof CERTIFICATES)[number]) => mailTextsOf(id, null)!.parts;

describe('the parts of the certificate mails', () => {
  it('are there for all nine, to sellers, with fixed paragraphs', () => {
    expect(CERTIFICATES).toHaveLength(9);
    for (const id of CERTIFICATES) {
      expect(mailDefinition(id)).toMatchObject({
        recipient: 'seller',
        topic: 'certificates',
        paragraphs: 'fixed',
      });
    }
  });

  // ADR-0019: a part that joins this list is a sentence about a certificate that a person could reword.
  it('open only the sentence about where the seller goes next', () => {
    const open = CERTIFICATES.flatMap((id) =>
      partsOf(id)
        .filter(({ lock }) => lock === null)
        .map((part) => [id.replace('certification.', ''), part.id, part.text]),
    );
    expect(open).toEqual([
      [
        'decision.approved',
        'next-step',
        'Open your seller panel to see its status and the date by which it needs renewing.',
      ],
      [
        'decision.changes-requested',
        'next-step',
        'Open your seller panel, correct the certificate and submit it again.',
      ],
      ['decision.declined', 'next-step', 'You can add a new certificate in your seller panel.'],
      [
        'issuer-request.issuer-added',
        'next-step',
        'Open your seller panel, choose the issuer in your certificate and submit it for review.',
      ],
      [
        'issuer-request.not-accepted',
        'next-step',
        'You can choose another listed issuer in your seller panel, or contact support.',
      ],
      ['expiry.warning', 'next-step', 'Open your seller panel to renew it.'],
    ]);
  });

  it('take the reason only in its own locked line', () => {
    for (const id of CERTIFICATES) {
      for (const { id: part, slots } of partsOf(id)) {
        if (part !== 'reason') expect(slots?.allowed ?? []).not.toContain('reason');
      }
    }
  });
});

describe('certificateDecisionMail', () => {
  it('leaves the reason out when there is none, without a gap', () => {
    const facts = { decision: 'declined', typeCode: 'halal' } as const;
    const { text } = certificateDecisionMail({ ...facts, reasonLabel: null }, NONE);
    expect(text).not.toContain('Reason');
    expect(text).not.toContain('\n\n\n');
    const withReason = certificateDecisionMail({ ...facts, reasonLabel: 'Not readable' }, NONE);
    expect(withReason.text).toContain('\n\nReason: Not readable\n\n');
  });

  it('never shows a reason for an approval', () => {
    const facts = { decision: 'approved', typeCode: 'halal', reasonLabel: 'Fine' } as const;
    expect(certificateDecisionMail(facts, NONE).text).not.toContain('Fine');
  });

  it('is sent with the words in force, and keeps the decision', () => {
    const id = 'certification.decision.declined';
    const checked = checkEditedText(id, null, {
      texts: { 'next-step': 'Add another one in your panel.' },
      removed: [],
      added: [],
    });
    if (!checked.fits) throw new Error(JSON.stringify(checked.problems));
    const { subject, text } = certificateDecisionMail(
      { decision: 'declined', typeCode: 'halal', reasonLabel: null },
      { of: (mail, state) => (mail === id && state === null ? checked.texts : null) },
    );
    expect(subject).toBe('Your certificate was not accepted');
    expect(text).toContain('could not accept it.\n\nAdd another one in your panel.\n');
  });
});

it('never shows a reason for an added issuer', () => {
  const facts = { outcome: 'issuer-added', typeCode: 'halal', reasonLabel: 'Known' } as const;
  expect(issuerRequestMail(facts, NONE).text).not.toContain('Known');
});

it('names the day to submit a renewal by only while it is ahead', () => {
  const facts = { typeCode: 'halal', expiryDate: '2026-12-31' };
  expect(expiryWarningMail({ ...facts, submitBy: '2026-12-17' }, NONE).text).toContain(
    'submit your renewed certificate by 2026-12-17, so',
  );
  expect(expiryWarningMail({ ...facts, submitBy: null }, NONE).text).toContain(
    'submit your renewed certificate now, so',
  );
});

// The derecognition mail of certification slice 12 (design 12; Q6): the type and the issuer's public name only.
describe('issuerDerecognisedMail', () => {
  it('says why and what to do, for any type code (AU and ZZ types alike)', () => {
    for (const typeCode of ['halal', 'qorvane']) {
      const mail = issuerDerecognisedMail({ typeCode, issuerName: 'Example Authority' }, NONE);
      expect(mail.subject).toBe('Your certificate no longer counts');
      expect(mail.text).toContain(
        `We no longer recognise Example Authority as an issuer of ${typeCode} certificates.`,
      );
      expect(mail.text).toContain('add a certificate from an issuer we recognise');
    }
  });

  it('keeps every value on one line: control and format characters become spaces', () => {
    const { text } = issuerDerecognisedMail(
      { typeCode: 'halal', issuerName: 'Evil\r\nBcc: x@example.com\u202e' },
      NONE,
    );
    expect(text).toContain('We no longer recognise Evil Bcc: x@example.com as an issuer');
    expect(text.split('\n')).toHaveLength(6);
  });
});
