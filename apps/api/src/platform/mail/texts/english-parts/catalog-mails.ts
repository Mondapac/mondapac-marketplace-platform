// The mails of `catalog` to sellers as typed parts (email texts plan PR 2.3). Data only, as `parts/`.
// Mails to sellers, admins and agents are in English in every Market (owner decision), so this folder is
// apart from `parts/`: the manifest generator does not read it, and its texts get no translation key.
//
// None of these mails has a heading of its own but the certificate one: the layout shows the subject.
// The reason an admin wrote is a slot of a locked line and of no other part, so it never gets into a subject.
import type { MailTexts, TextPart } from '../mail-parts';
import {
  account,
  condition,
  kept,
  nextStep,
  paragraph,
  reason,
  subject,
  type Slots,
} from './common';

const opening = (text: string, slots: Slots): TextPart =>
  paragraph('opening', 'Opening text', text, slots);
/** What the seller can do, with a promise or a limit of ours in the same text: nobody rewords it. */
const lockedNextStep = (text: string, slots?: Slots): TextPart => condition(nextStep(text, slots));
/** What was decided: may be reworded, but the mail never goes out without it. */
const decision = (text: string): TextPart => ({
  ...paragraph('decision', 'What was decided', text),
  keep: true,
});

const BRAND = { brand: 'Sunrise Dates' };
const VALUE = { attribute: 'Origin', value: 'Kashmir' };
const askedValue = opening(
  'You asked for the value "{value}" on the field "{attribute}".',
  kept('value', 'attribute'),
);
const TAG = { tag: 'Ramadan' };
const askedTag = opening('You asked for the tag "{tag}".', kept('tag'));
const VARIANT = { product: 'P-7K3D9Q', variant: 'Size: 1 kg' };
const askedVariant = opening(
  'You asked for a new variant ({variant}) of product {product}.',
  kept('variant', 'product'),
);

export const MAIL_PARTS = {
  'catalog.brand-proposal.approved': account(
    [
      subject('Your brand proposal was approved'),
      {
        ...opening(
          'Good news: the brand "{brand}" you proposed is now in the brand list.',
          kept('brand'),
        ),
        greeting: true,
      },
      nextStep(
        'Your published products that name it in the Brand field are now linked to it. In the seller panel you can also pick it in the Brand field.',
      ),
    ],
    BRAND,
  ),
  'catalog.brand-proposal.merged': account(
    [
      subject('Your brand proposal was joined with a listed brand'),
      opening(
        'The brand "{brand}" you proposed is now part of "{listedBrand}" in the brand list.',
        kept('brand', 'listedBrand'),
      ),
      nextStep(
        'Products that name "{brand}" in the Brand field are linked to "{listedBrand}" when they are published. You can also pick "{listedBrand}" in the Brand field.',
        { allowed: ['brand', 'listedBrand'], required: [] },
      ),
    ],
    { ...BRAND, listedBrand: 'Sunrise' },
  ),
  'catalog.brand-proposal.turned-down': account(
    [
      subject('Your brand proposal was not accepted'),
      {
        ...opening(
          'Sorry: the brand "{brand}" you proposed was not added to the brand list.',
          kept('brand'),
        ),
        greeting: true,
      },
      reason,
      nextStep(
        'You can keep the name in the Brand field of your products, or pick a brand from the list.',
      ),
    ],
    { ...BRAND, reason: 'This is a product name, not a brand.' },
  ),
  'catalog.attribute-suggestion.approved': account(
    [
      subject('Your suggested value was added to "{attribute}"', kept('attribute')),
      askedValue,
      nextStep(
        'It was added to the list as "{listedValue}". Open your product in the seller panel and choose it.',
        kept('listedValue'),
      ),
    ],
    { ...VALUE, listedValue: 'Kashmir (India)' },
  ),
  'catalog.attribute-suggestion.mapped': account(
    [
      subject('A value on "{attribute}" covers your suggestion', kept('attribute')),
      askedValue,
      nextStep(
        'The list already has "{listedValue}", which fits. Open your product in the seller panel and choose it.',
        kept('listedValue'),
      ),
    ],
    { ...VALUE, listedValue: 'Kashmir (India)' },
  ),
  'catalog.attribute-suggestion.rejected': account(
    [
      subject('Your suggested value for "{attribute}" was not added', kept('attribute')),
      askedValue,
      decision('It was not added to the list.'),
      reason,
      nextStep('You can choose another value from the list, or suggest a different one.'),
    ],
    { ...VALUE, reason: 'Already covered by another value.' },
  ),
  'catalog.topic-suggestion.approved': account(
    [
      subject('Your suggested tag was added'),
      askedTag,
      lockedNextStep(
        'It was added to the list as "{listedTag}". Open your product in the seller panel and add it. Changes to tags are checked by us before they go live.',
        kept('listedTag'),
      ),
    ],
    { ...TAG, listedTag: 'Ramadan specials' },
  ),
  'catalog.topic-suggestion.mapped': account(
    [
      subject('A tag on the list covers your suggestion'),
      askedTag,
      lockedNextStep(
        'The list already has "{listedTag}", which fits. Open your product in the seller panel and add it. Changes to tags are checked by us before they go live.',
        kept('listedTag'),
      ),
    ],
    { ...TAG, listedTag: 'Ramadan specials' },
  ),
  'catalog.topic-suggestion.rejected': account(
    [
      subject('Your suggested tag was not added'),
      askedTag,
      decision('It was not added to the list.'),
      reason,
      nextStep('You can pick another tag from the list, or suggest a different one.'),
    ],
    { ...TAG, reason: 'Too close to another tag.' },
  ),
  'catalog.variant-request.approved': account(
    [
      subject('Your requested variant of {product} was added', kept('product')),
      askedVariant,
      lockedNextStep(
        'The variant was added to the product. It goes through the normal review, and you can sell it as soon as it is published. Open Sizes you sell on your offer in the seller panel to switch it on.',
      ),
    ],
    VARIANT,
  ),
  'catalog.variant-request.mapped': account(
    [
      subject('{product} already has a variant that fits', kept('product')),
      askedVariant,
      {
        ...nextStep(
          'The product already has a variant that fits your request. Open Sizes you sell on your offer in the seller panel and switch it on.',
        ),
        keep: true,
      },
    ],
    VARIANT,
  ),
  'catalog.variant-request.declined': account(
    [
      subject('Your requested variant of {product} was not added', kept('product')),
      askedVariant,
      decision('It was not added to the product.'),
      reason,
    ],
    { ...VARIANT, reason: 'The product is sold by weight only.' },
  ),
  'catalog.category-move': account(
    [
      subject('The category of your product {product} changed', kept('product')),
      opening(
        'Our team moved your product {product} from the category "{fromCategory}" to "{toCategory}".',
        kept('product', 'fromCategory', 'toCategory'),
      ),
      lockedNextStep(
        'Your product stays on sale. If the new category asks for details your product does not have yet, add them the next time you edit it.',
      ),
    ],
    { product: 'P-7K3D9Q', fromCategory: 'Tea', toCategory: 'Black tea' },
  ),
  // `yourProducts` is an English phrase ("3 of your products").
  'catalog.tax-correction': account(
    [
      subject('We corrected the tax category of {yourProducts}', kept('yourProducts')),
      {
        ...opening('Our team corrected the tax category of {yourProducts}:', kept('yourProducts')),
        holdsNext: true,
      },
      {
        id: 'products',
        type: 'paragraph',
        name: 'Products and their tax categories',
        text: '{products}',
        lock: 'data',
        slots: kept('products'),
      },
      condition(
        paragraph(
          'effect',
          'What changes and what does not',
          'The new tax category counts for orders placed from now on. Orders already placed, your prices and what you have on sale do not change.',
        ),
      ),
      lockedNextStep(
        'To see why, open the product in the seller panel and look at its history. If a change to one of these products is waiting for our review, open the product and submit it for review again.',
      ),
      {
        // Locked: the footer says that replies are read because the body has these words (render-mail.ts).
        id: 'questions',
        type: 'paragraph',
        name: 'Where to ask',
        text: 'Do you think this is a mistake? Reply to this email or contact seller support from your panel.',
        lock: 'shared',
      },
    ],
    {
      yourProducts: '2 of your products',
      products:
        '- Loose black tea, 500 g (P-7K3D9Q): from Taxable to GST-free\n- Mint tea, 20 bags (P-4M8T2X): from Taxable to GST-free',
    },
  ),
  // `offersShow` is an English phrase ("3 of your offers show"), because the verb goes with the number.
  'catalog.certificate-expiry': account(
    [
      {
        ...subject(
          'A certificate behind your {type} badges expires on {lastDay}',
          kept('type', 'lastDay'),
        ),
        lock: 'condition',
      },
      {
        id: 'heading',
        type: 'heading',
        name: 'Heading',
        text: 'A certificate behind your {type} badges expires on {lastDay}',
        lock: 'condition',
        slots: kept('type', 'lastDay'),
      },
      {
        id: 'badge-basis',
        type: 'paragraph',
        name: 'What the badge rests on, and until when',
        text: "{offersShow} the {type} badge on the basis of the manufacturer's certificate for the product. That certificate counts until the end of {lastDay} ({zone} time).",
        lock: 'condition',
        holdsNext: true,
        slots: kept('offersShow', 'type', 'lastDay', 'zone'),
      },
      {
        id: 'after-expiry',
        type: 'info',
        name: 'What happens after that day',
        text: 'If it is not renewed by then, those offers no longer show the {type} badge. You can keep selling them without it, or add your own {type} certificate.',
        lock: 'condition',
        holdsNext: true,
        slots: kept('type'),
      },
      // Open, it could say that nobody has to renew: no list of words knows every way to say that.
      lockedNextStep('Open your seller panel to see the offers concerned.'),
    ],
    {
      type: 'organic',
      offersShow: '3 of your offers show',
      lastDay: '2026-12-31',
      zone: 'Australia/Brisbane',
    },
  ),
  // Its text is approved by the owner (11 Nov 2026). `productsNeed` is an English phrase ("2 of your
  // products need"), because the verb goes with the number.
  'catalog.missing-details': account(
    [
      subject('{productsNeed} more details', kept('productsNeed')),
      {
        id: 'greeting',
        type: 'paragraph',
        name: 'Greeting',
        text: '{greeting},',
        lock: 'data',
        slots: kept('greeting'),
      },
      {
        id: 'opening',
        type: 'paragraph',
        name: 'Opening text',
        text: 'We have added new required details for some product categories. The products below are still on sale, and nothing changes for buyers right now. The next time you update one of them, you will need to fill in these details:',
        lock: 'condition',
        holdsNext: true,
      },
      {
        id: 'products',
        type: 'paragraph',
        name: 'Products and their missing details',
        text: '{products}',
        lock: 'data',
        slots: kept('products'),
      },
      {
        id: 'benefit',
        type: 'paragraph',
        name: 'Why it helps',
        text: 'Adding them now takes a minute and helps buyers find and compare your products.',
        lock: null,
      },
      {
        id: 'button',
        type: 'button',
        name: 'Button',
        text: 'Open your products',
        value: 'productsUrl',
        lock: null,
      },
      {
        // Locked: the footer says that replies are read because the body has these words (render-mail.ts).
        id: 'questions',
        type: 'paragraph',
        name: 'Where to ask',
        text: 'Questions? Reply to this email or contact seller support from your panel.',
        lock: 'shared',
      },
      {
        id: 'closing',
        type: 'paragraph',
        name: 'Closing',
        text: 'The Mondapac team',
        lock: null,
      },
    ],
    {
      productsNeed: '2 of your products need',
      greeting: 'Hi Sam',
      products: '- Loose black tea, 500 g: Origin, Caffeine\n- Saffron threads, 4 g: Origin',
      productsUrl: 'https://seller.mondapac.com.au/products?filter=missing-details',
    },
  ),
} as const satisfies Readonly<Record<string, MailTexts>>;
