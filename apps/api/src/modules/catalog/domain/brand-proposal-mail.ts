import type { BrandProposalOutcome } from './events';

// The one plain-text mail that tells a seller what became of their brand proposal (brands v2
// phase 4). English, as the panels are; no link, no HTML. The subject names no brand and no
// reason (email standard section 8); the body quotes the proposed name, the listed brand it was
// joined with and the admin's reason as plain text.

export interface BrandProposalMailFacts {
  readonly outcome: BrandProposalOutcome;
  /** The name the seller proposed. */
  readonly name: string;
  /** The listed brand the proposal was joined with (merged). */
  readonly mergedInto: string | null;
  /** The admin's reason (turned down), when one was given. */
  readonly reason: string | null;
}

export interface BrandProposalMail {
  readonly subject: string;
  readonly text: string;
}

export function brandProposalMail(facts: BrandProposalMailFacts): BrandProposalMail {
  if (facts.outcome === 'approved') {
    return {
      subject: 'Your brand proposal was approved',
      text: [
        `Good news: the brand "${facts.name}" you proposed is now in the brand list.`,
        '',
        'Products that name it in the Brand field are linked to it when they are published. Open your product in the seller panel and pick it in the Brand field.',
      ].join('\n'),
    };
  }
  if (facts.outcome === 'merged') {
    const into = facts.mergedInto ?? '';
    return {
      subject: 'Your brand proposal was joined with a listed brand',
      text: [
        `The brand "${facts.name}" you proposed is now part of "${into}" in the brand list.`,
        '',
        `Products that name "${facts.name}" in the Brand field are linked to "${into}" when they are published. You can also pick "${into}" in the Brand field.`,
      ].join('\n'),
    };
  }
  return {
    subject: 'Your brand proposal was not accepted',
    text: [
      `Sorry: the brand "${facts.name}" you proposed was not added to the brand list.`,
      ...(facts.reason === null ? [] : ['', `Reason: ${facts.reason}`]),
      '',
      'You can keep the name in the Brand field of your products, or pick a brand from the list.',
    ].join('\n'),
  };
}
