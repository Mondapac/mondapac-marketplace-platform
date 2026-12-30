import type { CertificationTypeCode } from './claim-types';
import { matchClaimTerms, prepareVocabulary } from './claim-text-matcher';

// The bare name of a type in a text (ADR-0068 decision 5). The types have claim terms that no text here
// holds, so only the names are at work.

const names: Readonly<Record<string, readonly string[]>> = {
  a: ['Halal', 'حلال', 'हलाल', '清真', 'ハラール', '할랄', 'Халяль'],
  b: ['Kosher', 'کوشر', 'كوشر', 'कोशर', '犹太洁食', 'コーシャ', '코셔'],
  c: ['Vegan', 'وگن', 'نباتي صرف', 'वीगन', '纯素', '비건', 'Веган'],
  d: ['Organic', 'Bio', 'ارگانیک', 'عضوي', 'ऑर्गेनिक', '有机', '유기농'],
};
const vocabulary = prepareVocabulary(
  Object.entries(names).map(([code, own]) => ({
    typeCode: code as CertificationTypeCode,
    terms: ['zzqxj'],
    names: own,
  })),
);
const found = (text: string) =>
  matchClaimTerms([text], vocabulary)[0]!
    .map((match) => match.typeCode)
    .join('');

describe('the bare name of a certification type', () => {
  it.each([
    ['وگن', 'c'],
    ['کیک وگن', 'c'],
    ['(وگن)', 'c'],
    ['وگن‌ها', 'c'],
    ['و‌گن', 'c'],
    ['این شکلات کوشر، تازه است', 'b'],
    ['عضوي', 'd'],
    ['زيتون عضوي', 'd'],
    ['العضوي', 'd'],
    ['خبز وكوشر', 'b'],
    ['بالكوشر', 'b'],
    ['النباتي الصرف', 'c'],
    ['हलाल', 'a'],
    ['ताज़ा हलाल।', 'a'],
    ['वीगन केक', 'c'],
    ['清真', 'a'],
    ['新鲜清真牛腩', 'a'],
    ['清 真', 'a'],
    ['清真相关', 'a'],
    ['有机', 'd'],
    ['有機', 'd'],
    ['有机油', 'd'],
    ['有机制作', 'd'],
    ['有机会员店', 'd'],
    ['看清真相，清真', 'a'],
    ['纯素蛋糕', 'c'],
    ['纯素色拉', 'c'],
    ['纯素材料', 'c'],
    ['有机关东煮', 'd'],
    ['有机会席料理', 'd'],
    ['还清真正宗', 'a'],
    ['看清真正宗', 'a'],
    ['还有机洗发水', 'd'],
    ['只有机洗衣液', 'd'],
    ['还有机能量棒', 'd'],
    ['还有机主食', 'd'],
    ['只有机种子', 'd'],
    ['还有机种养', 'd'],
    ['还有机制品', 'd'],
    ['还有机组合装', 'd'],
    ['还有机动物奶油', 'd'],
    ['还有机身体乳', 'd'],
    ['还有机洗碗液', 'd'],
    ['还有机洗涤剂', 'd'],
    ['还有机洗浴露', 'd'],
    ['还有机洗脸奶', 'd'],
    ['还有机洗剂', 'd'],
    ['还有机主粮', 'd'],
    ['还有机主料', 'd'],
    ['还有机种苗', 'd'],
    ['还有机制茶', 'd'],
    ['纯素颜料', 'c'],
    ['コーシャ塩', 'b'],
    ['وبالكوشر', 'b'],
    ['ハラール', 'a'],
    ['비건은', 'c'],
    ['코셔 소금', 'b'],
    ['веган', 'c'],
  ])('is found in "%s"', (text, types) => {
    expect(found(text)).toBe(types);
  });

  it.each([
    // Persian: fleet, wheat, Uganda, Bougainvillea.
    'ناوگان حمل و نقل',
    'نان جو و گندم',
    'قهوه اوگاندا',
    'گل بوگن ویل',
    // Arabic: membership, vegetarian.
    'عضوية المتجر',
    'طعام نباتي',
    // Hindi: solution, bring a solution, a name, first.
    'समस्या का हल',
    'हल लाएँ',
    'हल लोग',
    'हिलाल स्टोर',
    'पहला प्रोडक्ट',
    // Chinese: opportunity, all models, see the truth, plain colour, acrylic, clear and really good.
    '有机会再来',
    '所有机型',
    '现有机型',
    '没有机制作用说明',
    '没有机会',
    '看清真相',
    '认清真伪',
    '高清真彩',
    '纯素色T恤',
    '有机玻璃',
    '看得清，真好',
    // Korean: "preparation"; Latin: a text about a shop.
    '준비건',
    // Japanese: cat shampoo.
    'ネコシャンプー',
    '没有机油',
    '设有机房',
    '所有機種対応',
    '只有机洗',
    '没有机制作用说明',
    '没有机身颜色可选',
    '具有机动性',
    'Shop bio and story',
    'Fresh bread',
  ])('is not found in "%s"', (text) => {
    expect(found(text)).toBe('');
  });

  it('reads a name of more words, or with a sign in it, as those words in that order', () => {
    const own = (name: string, text: string) =>
      matchClaimTerms(
        [text],
        prepareVocabulary([
          { typeCode: 'c' as CertificationTypeCode, terms: ['zzqxj'], names: [name] },
        ]),
      )[0]!.length;
    expect(own('نباتي-صرف', 'طعام نباتي')).toBe(0);
    expect(own('نباتي-صرف', 'طعام نباتي صرف')).toBe(1);
    expect(own('وگن / گیاهی', 'غذای وگن / گیاهی')).toBe(1);
  });

  it('adds nothing when a type has no names', () => {
    const none = prepareVocabulary([{ typeCode: 'c' as CertificationTypeCode, terms: ['zzqxj'] }]);
    expect(matchClaimTerms(['وگن'], none)).toEqual([[]]);
  });
});
