// The mail that tells a seller's Owner what became of their business activity change request
// (business activities v2 phase 3). Plain text: the mail transport lays it out (Mondapac email
// standard v1.0) and escapes every value in HTML. English only (sellers get English, john 11 Nov).
// It names only the activities (the Market's own names) and, for a turn-down, the admin's reason.
// The working text is proposed to john for approval before merge (Definition of Done, mail slices).

export interface ActivityRequestMailFacts {
  readonly outcome: 'approved' | 'turned-down';
  /** The main activity's name after the decision; null when the store has none. */
  readonly main: string | null;
  /** The other activities' names after the decision. */
  readonly others: readonly string[];
  /** The admin's reason (a turn-down always has one). */
  readonly reason: string | null;
}

export interface ActivityRequestMail {
  readonly subject: string;
  readonly text: string;
}

export function activityRequestMail(facts: ActivityRequestMailFacts): ActivityRequestMail {
  const now = [
    `Main activity: ${facts.main ?? 'none'}`,
    `Other activities: ${facts.others.length === 0 ? 'none' : facts.others.join(', ')}`,
  ];
  if (facts.outcome === 'approved') {
    return {
      subject: 'Your business activity change was approved',
      text: [
        'Your business activity change was approved',
        '',
        'Mondapac approved your request to change the business activities of your store. Your store now has:',
        '',
        ...now,
        '',
        'You can offer products in the departments these activities open. You can see them under Store profile in your seller panel.',
        '',
      ].join('\n'),
    };
  }
  return {
    subject: 'Your business activity change was not approved',
    text: [
      'Your business activity change was not approved',
      '',
      'Mondapac did not approve your request to change the business activities of your store. Your store keeps:',
      '',
      ...now,
      ...(facts.reason === null ? [] : ['', `Reason: ${facts.reason}`]),
      '',
      'You can send a new request from Store profile in your seller panel.',
      '',
    ].join('\n'),
  };
}
