/**
 * The claim words in a short text that a seller writes and buyers read as it is: the name of a gift,
 * a discount code. A seller can hide a claim there on purpose, nobody approves the text first, and
 * another name is quickly found. So this check reads more than `hasClaimWord` and takes no exception:
 * words glued together ("GETCERTIFIED"), a sign inside a word of any script ("할.랄"), a number or a
 * capital as the end of a word ("APPROVED10", "FreshBio"), and phrases that only a person would call
 * a claim. Not for translations or model output: ordinary words of a long text would be refused.
 */
import { carriesClaimOf, claimReadings, foldForClaims, hasClaimWord } from './claim-words';
import { MARKED_SCRIPTS } from './claim-words-by-language';

// Long enough to stand inside another word by intent only; written as `foldForClaims` leaves them.
const GLUED = new RegExp(
  [
    'h+a+l+a+l+',
    // "Sharam", "Bharam", "Dharam" and "Aharam" are names, "Muharam" is a month.
    '(?<![sbd]|mu|(?<!\\p{L})a)haram',
    'helal',
    's[hy]ariah',
    'kashrut',
    'ko+sher',
    // Not "VEG-AND-FRUIT".
    `veg${'an'}(?!d)`,
    'vegetar',
    'organic',
    'organik',
    'certif',
    'sertifi',
    'zertifi',
    'accredit',
    'approved',
    'permitted',
    'gluten',
    'allerg',
    'zabih',
    'dhabih',
    't(?:h?ay|oy)yib',
    'muslim',
    'islamic',
    'jakim',
    'plantbased',
    'fairtrade',
    'nongmo',
    'c(?:o?e)liac',
    '(?:pork|alcohol|lard|gelatin|lactose|dairy|nuts?|eggs?|soy|meat|milk|wheat|sesame|sugar|gmo)free(?!sh|de)',
    '(?:no|non|zero|without)(?:pork|alcohol|lard|gelatin|lactose|dairy|nuts?|gmo)',
    'халял',
    'халал',
    'кошер',
    'веган',
    'вегетар',
    'органическ',
    'сертифи',
    'χαλαλ',
    'πιστοποι',
    'βιγκαν',
  ].join('|'),
  'iu',
);

const FREE_OF = String.raw`(?:بدون|فاقد|بلا|عاری\s+از|خال(?:ی|یه)?\s+من)`;
const FOODS_FA_AR = String.raw`(?:ال)?(?:خوک|خنزیر|الکل|کحول|گلوتن|غلوتین|لاکتوز|ژلاتین|جیلاتین|شکر|سکر|قند|لبنیات|البان|شیر|حلیب|گوشت|لحم|لحوم|تخم\s?مرغ|بیض|اجیل|مکسرات|بادام|سویا|صویا|گندم|قمح)`;
/** Persian and Arabic phrases in the folded letters: religious law, "approved", "free of". */
const PHRASES = new RegExp(
  [
    String.raw`(?<!\p{L})(?:ال)?شرع(?!\p{L})`,
    String.raw`تایید\s*شده`,
    String.raw`(?<!\p{L})(?:معتمده|المعتمد)(?!\p{L})`,
    `(?<!\\p{L})${FREE_OF}[\\s\\p{P}\\p{S}]*(?:هیچ\\s+|ای\\s+)?${FOODS_FA_AR}`,
  ].join('|'),
  'u',
);

const SIGNS = /[\p{P}\p{S}]+/gu;
/** A sign between two letters of a script that writes its words in few signs; a space alone parts two words. */
const SIGN_INSIDE = new RegExp(
  `(?<=[${MARKED_SCRIPTS}]\\p{M}*)\\s*[\\p{P}\\p{S}]+\\s*(?=[${MARKED_SCRIPTS}])`,
  'gu',
);
/** Where a reader sees a new word although no space stands there: "BIO10", "FreshBio". */
const NEW_WORD = /(?<=\p{L})(?=\p{N})|(?<=\p{N})(?=\p{L})|(?<=\p{Ll})(?=\p{Lu})/gu;
// The languages with claim words that `hasClaimWord` leaves out, as they are ordinary in others.
const OWN_LISTS = ['zh', 'hi'] as const;

const holds = (text: string): boolean =>
  hasClaimWord(text) || OWN_LISTS.some((language) => carriesClaimOf(language, text));

function claims(input: string): boolean {
  const text = input.normalize('NFKC');
  return (
    holds(input) ||
    holds(text.replace(SIGN_INSIDE, '')) ||
    hasClaimWord(text.replace(NEW_WORD, ' ')) ||
    PHRASES.test(foldForClaims(text)) ||
    claimReadings(input).some((reading) => GLUED.test(reading.replace(SIGNS, '')))
  );
}

/** Whether a name or a code that a seller wrote claims a certification, a diet or "free of". */
export function hasClaimWordInSellerText(input: string): boolean {
  // Some readings take a capital I for an l, which hides "C3RTIFIED": a code is all capitals.
  return claims(input) || (input.includes('I') && claims(input.replaceAll('I', 'i')));
}
