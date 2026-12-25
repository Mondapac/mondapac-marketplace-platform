// The receipt a seller's Owner gets once their application is really submitted (seller sign-up
// journey, PR 0.1). Plain text: the mail transport lays it out (Mondapac email standard v1.0) and
// escapes every value in HTML. English only (sellers get English, john 11 Nov). It holds no value
// of the seller's file: no name, no store, no business number, no phone, no address. It promises no answer time yet: that comes
// with the review deadline of the same plan.

export interface ApplicationReceiptMail {
  readonly subject: string;
  readonly text: string;
}

export interface ApplicationReceiptMailFacts {
  /** The file had an earlier submission (withdrawn or not approved): the seller submitted again. */
  readonly resubmission: boolean;
  /** When it was submitted, written out in the seller's own zone. */
  readonly submittedAt: string;
  /** The seller panel's sign-in page; without one the mail has no button. */
  readonly signInPage: string | null;
}

export function applicationReceiptMail(facts: ApplicationReceiptMailFacts): ApplicationReceiptMail {
  const { resubmission, submittedAt, signInPage } = facts;
  return {
    subject: resubmission
      ? 'We have your Mondapac seller application again'
      : 'We have your Mondapac seller application',
    text: [
      resubmission ? 'We have your application again' : 'We have your application',
      '',
      resubmission
        ? `Thank you for submitting your seller application again. We got your business and shop details on ${submittedAt}. We'll review them and email you when there's a decision.`
        : `Thank you for submitting your seller application. We got your business and shop details on ${submittedAt}. We'll review them and email you when there's a decision.`,
      '',
      "You don't need to do anything until then. If you change your details while you wait, your submission is withdrawn and you'll need to submit again. Your details stay saved.",
      '',
      ...(signInPage === null
        ? []
        : ['View your application (you will be asked to sign in):', signInPage, '']),
      'This email is about your seller account. A customer account with the same email is separate.',
      '',
      'This is an automatic message from Mondapac. Replies are not read.',
      '',
    ].join('\n'),
  };
}
