// The text of the mail to a seller's Owner when an admin switches AI on for the seller (Hassan L4
// on PR 860; AI switch-on, 6 Dec 2026). Plain text: the mail transport lays it out (Mondapac email
// standard v1.0) and escapes every value in HTML. English only (sellers get English, john 11 Nov).
// The text holds no value of the seller: no name, no address, no number. The working text is
// proposed to john for approval before merge (Definition of Done, mail slices).

export interface AiAccessMail {
  readonly subject: string;
  readonly text: string;
}

export function aiAccessEnabledMail(): AiAccessMail {
  return {
    subject: 'Write with AI is now available in your seller panel',
    text: [
      'Write with AI is now available in your seller panel',
      '',
      'Mondapac has switched on Write with AI for your store. It is a button in the product description form that drafts a description for you.',
      '',
      'You stay in control. It only suggests text: you read it, change it and save it yourself, and nothing is published until you submit it. Check the text before you save it, especially any claim about certification, ingredients or allergens.',
      '',
      'It works only from the product details you enter in that form. It is not given your sales, orders, customers or payment details.',
      '',
      'Using it is optional. If you would rather not have it, ask the Mondapac team and we will switch it off for your store.',
      '',
    ].join('\n'),
  };
}
