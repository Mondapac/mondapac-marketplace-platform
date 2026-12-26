import { plainProductName, popupTextPrefix, popupTextsOf, popupWordsIn } from './popup-texts';
import { HEADLINE_MAX, type PopupContent } from './popups';

const ID = '0190a000-0000-7000-8000-0000000000a1';
const P = popupTextPrefix(ID);
const content = (over: Partial<PopupContent> = {}): PopupContent => ({
  layout: 'card',
  eyebrow: 'New',
  headline: "It's here",
  body: null,
  look: null,
  art: null,
  benefits: [],
  ctaLabel: 'Shop now',
  ctaPath: '/offers',
  dismissLabel: 'Not now',
  image: { ref: 'fruits', alt: 'A bowl of fruit', decorative: false, phone: null },
  picture: null,
  offer: null,
  offerFacts: null,
  alignment: 'center',
  ...over,
});

describe('the words of a popup in another language (popup upgrade PR 4.3)', () => {
  it('has each benefit of a sign-up form as a text of its own', () => {
    const form = content({
      layout: 'sign-up',
      eyebrow: null,
      headline: 'Make your next shop easier',
      benefits: ['Keep your cart', "Follow the stores you're into"],
      ctaLabel: null,
      ctaPath: null,
      dismissLabel: null,
      image: null,
    });
    expect(popupTextsOf(ID, form)).toEqual([
      { key: `${P}headline`, english: 'Make your next shop easier' },
      { key: `${P}benefit-1`, english: 'Keep your cart' },
      { key: `${P}benefit-2`, english: "Follow the stores you''re into" },
    ]);
    // One that is not translated yet stays English, in its place.
    expect(popupWordsIn(ID, form, { [`${P}benefit-2`]: 'fa' }).benefits).toEqual([
      'Keep your cart',
      'fa',
    ]);
  });

  it('asks a translator for each word that is set, as an ICU literal', () => {
    expect(popupTextsOf(ID, content())).toEqual([
      { key: `${P}eyebrow`, english: 'New' },
      { key: `${P}headline`, english: "It''s here" },
      { key: `${P}button`, english: 'Shop now' },
      { key: `${P}dismiss`, english: 'Not now' },
      { key: `${P}alt`, english: 'A bowl of fruit' },
    ]);
    const plain = content({
      eyebrow: null,
      dismissLabel: null,
      image: { ref: 'fruits', alt: '', decorative: true, phone: null },
    });
    expect(popupTextsOf(ID, plain).map(({ key }) => key)).toEqual([`${P}headline`, `${P}button`]);
  });

  it('puts each translation in its place, keeps the English of the others and every setting', () => {
    const words = popupWordsIn(ID, content(), {
      [`${P}headline`]: "ا''ینجاست",
      [`${P}alt`]: 'ظرف میوه',
      // A word this version does not have is never added.
      [`${P}body`]: 'متن',
    });
    expect(words).toEqual(
      content({
        headline: "ا'ینجاست",
        image: { ref: 'fruits', alt: 'ظرف میوه', decorative: false, phone: null },
      }),
    );
    expect(popupWordsIn(ID, content(), null)).toEqual(content());
  });

  it('translates the description and "Not now" of a picture-only popup', () => {
    const picture = {
      desktop: { ref: '0190a000-0000-7000-8000-0000000000b1' },
      phone: null,
      description: 'Eid sale: 20% off lamb',
      linkPath: '/offers',
    };
    const poster = content({
      layout: 'picture',
      eyebrow: null,
      headline: null,
      ctaLabel: null,
      ctaPath: null,
      image: null,
      picture,
    });
    expect(popupTextsOf(ID, poster)).toEqual([
      { key: `${P}dismiss`, english: 'Not now' },
      { key: `${P}description`, english: 'Eid sale: 20% off lamb' },
    ]);
    expect(
      popupWordsIn(ID, poster, {
        [`${P}description`]: 'حراج عید: ۲۰٪ تخفیف بره',
        // A word of a card is never added to a picture.
        [`${P}headline`]: 'متن',
      }),
    ).toEqual({ ...poster, picture: { ...picture, description: 'حراج عید: ۲۰٪ تخفیف بره' } });
  });

  it('keeps the English for a translation that is too long or not plain', () => {
    const headline = (text: string) =>
      popupWordsIn(ID, content(), { [`${P}headline`]: text }).headline;
    const fits = 'ب'.repeat(HEADLINE_MAX * 2);
    expect(headline(fits)).toBe(fits);
    expect(headline(`${fits}ب`)).toBe("It's here");
    expect(headline('<b>سلام</b>')).toBe("It's here");
    expect(headline('سلام {name}')).toBe("It's here");
  });

  it("makes a product's name plain and short", () => {
    expect(plainProductName(' Dates <b>1 kg</b>  ')).toBe('Dates b 1 kg /b');
    expect([...plainProductName('x'.repeat(200))]).toHaveLength(120);
  });
});
