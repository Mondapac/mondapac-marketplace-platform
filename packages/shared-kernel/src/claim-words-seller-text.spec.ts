import { hasClaimWord, hasClaimWordInSellerText } from './index';

const refused = (texts: readonly string[]) => texts.filter(hasClaimWordInSellerText);

describe('a claim in a name or a code that a seller writes', () => {
  it.each([
    [
      'split by a sign',
      ['清.真', '清|真', '清/真', '할.랄', '할|랄 치킨', 'ह.लाल', 'ह|लाल', '有·机', 'ハ.ラ.ル'],
    ],
    [
      'glued together',
      [
        'GETCERTIFIED',
        'ALLGLUTENFREE',
        'MYHALALSHOP',
        'NOHARAM',
        'EATVEGANNOW',
        'BESTORGANIC',
        'DAIRYFREE20',
        'SAVE-NOPORK',
        'GET-CERT-IFIED',
        'GETCERT1F1ED',
        'BUYH4L4L',
        'C3RTIFIED',
        'GETC3RTIFIED',
        '0RGANIC',
        'ORG4NIC',
        'SUPERHELAL',
        'MYSHARIAH',
        'GETZABIHA',
        'GETKASHRUT',
        'NONUTS',
        'WITHOUTPORK',
        'SUPERХАЛЯЛЬ',
      ],
    ],
    ['with a number or a capital behind', ['APPROVED10', 'BIO10', 'GF20', '20GF', 'FreshBio']],
    [
      'in plain Persian and Arabic',
      [
        'مورد تایید شرع',
        'مورد تأیید شرع',
        'هدیه تایید شده',
        'بدون خوک',
        'فاقد الکل',
        'هدية معتمدة',
        'خالي من الكحول',
        'بدون لحم الخنزير',
        'بدون\u200cخوک',
        'بدون.خوک',
        'بدون - خوک',
        'خالٍ من الكحول',
        'خال من الكحول',
      ],
    ],
    ['in Latin letters', ['Tayyib gift', 'toyyib', 'THAYYIB5']],
    ['of one language only', ['清眞', '回民 礼物']],
  ])('is seen when it is %s', (_, texts) => {
    expect(texts.filter((text) => !hasClaimWordInSellerText(text))).toEqual([]);
  });

  it('is seen wherever the shared words see it', () => {
    for (const text of ['Halal certified gift', 'h.a.l.a.l', 'glutenfrei', 'هدیه حلال', '清真']) {
      expect([text, hasClaimWord(text), hasClaimWordInSellerText(text)]).toEqual([
        text,
        true,
        true,
      ]);
    }
  });

  it('is not seen in the ordinary names and codes of a shop', () => {
    expect(
      refused([
        'Welcome gift',
        'Thank you for following',
        '10% off your first order',
        'WELCOME10',
        'SAVE20',
        'FREESHIP',
        'EID2026',
        'RAMADAN25',
        'NOWRUZ15',
        'SUMMERSALE',
        'BIRYANI5',
        'FRESHFISH',
        'MEATLOVERS',
        'BigBox',
        'DateBox20',
        'NUTS4YOU',
        'KOSHARI10',
        'VEG-AND-FRUIT',
        'FRUIT-VEG-AND-NUTS',
        'MEAT-FREESHIP',
        'MEATFREEDELIVERY',
        'MUHARAM10',
        'Dharam Foods',
        'Aharam Kitchen',
        'خال من الرسوم',
        'MILKDEAL',
        'Fresh fish deal',
        'Aisha Lal gift',
        'Sharam Foods',
        'هدیه خوش‌آمد',
        'تخفیف خرید اول',
        'پروژه مشروع',
        'هدية ترحيب',
        'بدون هزینه ارسال',
        'خصم ١٠٪',
        '欢迎礼物',
        '新用户 9.5折',
        '첫 구매 할인',
        'पहला ऑर्डर छूट',
        'यह लाल कपड़ा',
        'हरा मग',
        'ご来店ありがとう',
        'Добро пожаловать',
        'Willkommensgeschenk',
        'Benvenuto 10',
        'Selamat datang',
      ]),
    ).toEqual([]);
  });

  it('does not make the check of translations and of model output stricter', () => {
    expect(['GETCERTIFIED', '할.랄', 'بدون خوک'].filter(hasClaimWord)).toEqual([]);
  });

  it('stays fast on a long run of letters or signs', () => {
    const start = Date.now();
    for (const text of [
      'a'.repeat(5000),
      'هبدون '.repeat(900),
      '清.'.repeat(2500),
      'no'.repeat(2500),
    ])
      hasClaimWordInSellerText(text);
    expect(Date.now() - start).toBeLessThan(3000);
  });
});
