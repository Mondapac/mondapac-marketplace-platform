import { fingerprintOf } from './fingerprint';
import { PageFileError, pageTextsOf } from './page-texts';

const HEADER = ['#', 'Type', 'Key', 'English', 'Notes', 'Persian', 'Fingerprint', 'Status'];
const ID = '019b0000-0000-7000-8000-abcdefabcdef';
const row = (key: string, english: string, type = 'page', fingerprint = fingerprintOf(english)) => [
  '1',
  type,
  key,
  english,
  '',
  '',
  fingerprint,
  'Missing',
];

describe('pageTextsOf', () => {
  it('takes the pages of the platform and leaves the words of campaigns to people', () => {
    const help = `page.help-returns.${ID}.b0`;
    const home = `page.home.section.${ID}.title`;
    const campaign = [`page.l-${ID}.${ID}.title`, `page.p-${ID}.heading`, `showcase.${ID}.title`];
    expect(
      pageTextsOf([
        HEADER,
        row(help, 'Your refund'),
        row(home, 'Shop by category'),
        ...campaign.map((key) => row(key, 'Lamb from Kedron Butchers')),
        row('cart.title', 'Cart', 'site'),
      ]),
    ).toEqual({
      texts: [
        { key: help, english: 'Your refund', fingerprint: fingerprintOf('Your refund') },
        { key: home, english: 'Shop by category', fingerprint: fingerprintOf('Shop by category') },
      ],
      leftOut: campaign,
    });
  });

  it('finds the columns by their names', () => {
    const file = [
      ['Fingerprint', 'English', 'Key', 'Type'],
      [fingerprintOf('Help'), 'Help', 'page.help.a.b0', 'page'],
    ];
    expect(pageTextsOf(file).texts).toHaveLength(1);
    expect(() => pageTextsOf([['Key', 'English', 'Type']])).toThrow('no column Fingerprint');
    expect(() => pageTextsOf([])).toThrow(PageFileError);
  });

  it('refuses a file somebody edited', () => {
    const good = row('page.help.a.b0', 'Help');
    const edited = row('page.help.a.b1', 'Other words', 'page', fingerprintOf('Help'));
    expect(() => pageTextsOf([HEADER, good, edited])).toThrow(/^row 3: the English/u);
    expect(() => pageTextsOf([HEADER, good, good])).toThrow(/^row 3: .*twice/u);
  });
});
