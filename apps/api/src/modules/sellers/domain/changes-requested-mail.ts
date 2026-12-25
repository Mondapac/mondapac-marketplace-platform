// The mail a seller's Owner gets when a reviewer asks for changes on their application (ADR-0071
// decision 1.7). Plain text: the mail transport lays it out (Mondapac email standard v1.0) and
// escapes every value in HTML. English only (sellers get English, john 11 Nov). It says that changes
// are needed, never which part or why: that is on the seller's own page, after signing in.

export interface ChangesRequestedMail {
  readonly subject: string;
  readonly text: string;
}

export interface ChangesRequestedMailFacts {
  /** The seller panel's sign-in page; without one the mail has no button. */
  readonly signInPage: string | null;
}

export function changesRequestedMail(facts: ChangesRequestedMailFacts): ChangesRequestedMail {
  const { signInPage } = facts;
  return {
    subject: 'Your Mondapac seller application needs changes',
    text: [
      'Your application needs changes',
      '',
      "We've looked at your seller application, and we need you to change some details before we can decide.",
      '',
      'Sign in to see what to change, then submit your application again. The details you gave us are saved, so you only need to fix what we ask for.',
      '',
      ...(signInPage === null
        ? []
        : ['See what to change (you will be asked to sign in):', signInPage, '']),
      'This email is about your seller account. A customer account with the same email is separate.',
      '',
      'This is an automatic message from Mondapac. Replies are not read.',
      '',
    ].join('\n'),
  };
}
