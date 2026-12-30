import { languageOf } from '@mondapac/shared-kernel';

/** The code of the country of origin attribute, a Core member (core group plan). */
export const ORIGIN_ATTRIBUTE = 'country-of-origin';

/**
 * The ISO 3166-1 list (alpha-2 codes with English short names): the system list a country of
 * origin is chosen from (attributes A7). A code is stored lower case, the way an option code is.
 * The list is a fixed standard; a change of the standard is a code change, not data an admin edits.
 */
export const ISO_COUNTRIES: readonly (readonly [code: string, name: string])[] = [
  ['ad', 'Andorra'],
  ['ae', 'United Arab Emirates'],
  ['af', 'Afghanistan'],
  ['ag', 'Antigua and Barbuda'],
  ['ai', 'Anguilla'],
  ['al', 'Albania'],
  ['am', 'Armenia'],
  ['ao', 'Angola'],
  ['aq', 'Antarctica'],
  ['ar', 'Argentina'],
  ['as', 'American Samoa'],
  ['at', 'Austria'],
  ['au', 'Australia'],
  ['aw', 'Aruba'],
  ['ax', 'Åland Islands'],
  ['az', 'Azerbaijan'],
  ['ba', 'Bosnia and Herzegovina'],
  ['bb', 'Barbados'],
  ['bd', 'Bangladesh'],
  ['be', 'Belgium'],
  ['bf', 'Burkina Faso'],
  ['bg', 'Bulgaria'],
  ['bh', 'Bahrain'],
  ['bi', 'Burundi'],
  ['bj', 'Benin'],
  ['bl', 'Saint Barthélemy'],
  ['bm', 'Bermuda'],
  ['bn', 'Brunei Darussalam'],
  ['bo', 'Bolivia'],
  ['bq', 'Bonaire, Sint Eustatius and Saba'],
  ['br', 'Brazil'],
  ['bs', 'Bahamas'],
  ['bt', 'Bhutan'],
  ['bv', 'Bouvet Island'],
  ['bw', 'Botswana'],
  ['by', 'Belarus'],
  ['bz', 'Belize'],
  ['ca', 'Canada'],
  ['cc', 'Cocos (Keeling) Islands'],
  ['cd', 'Congo, The Democratic Republic of the'],
  ['cf', 'Central African Republic'],
  ['cg', 'Congo'],
  ['ch', 'Switzerland'],
  ['ci', "Côte d'Ivoire"],
  ['ck', 'Cook Islands'],
  ['cl', 'Chile'],
  ['cm', 'Cameroon'],
  ['cn', 'China'],
  ['co', 'Colombia'],
  ['cr', 'Costa Rica'],
  ['cu', 'Cuba'],
  ['cv', 'Cabo Verde'],
  ['cw', 'Curaçao'],
  ['cx', 'Christmas Island'],
  ['cy', 'Cyprus'],
  ['cz', 'Czechia'],
  ['de', 'Germany'],
  ['dj', 'Djibouti'],
  ['dk', 'Denmark'],
  ['dm', 'Dominica'],
  ['do', 'Dominican Republic'],
  ['dz', 'Algeria'],
  ['ec', 'Ecuador'],
  ['ee', 'Estonia'],
  ['eg', 'Egypt'],
  ['eh', 'Western Sahara'],
  ['er', 'Eritrea'],
  ['es', 'Spain'],
  ['et', 'Ethiopia'],
  ['fi', 'Finland'],
  ['fj', 'Fiji'],
  ['fk', 'Falkland Islands (Malvinas)'],
  ['fm', 'Micronesia, Federated States of'],
  ['fo', 'Faroe Islands'],
  ['fr', 'France'],
  ['ga', 'Gabon'],
  ['gb', 'United Kingdom'],
  ['gd', 'Grenada'],
  ['ge', 'Georgia'],
  ['gf', 'French Guiana'],
  ['gg', 'Guernsey'],
  ['gh', 'Ghana'],
  ['gi', 'Gibraltar'],
  ['gl', 'Greenland'],
  ['gm', 'Gambia'],
  ['gn', 'Guinea'],
  ['gp', 'Guadeloupe'],
  ['gq', 'Equatorial Guinea'],
  ['gr', 'Greece'],
  ['gs', 'South Georgia and the South Sandwich Islands'],
  ['gt', 'Guatemala'],
  ['gu', 'Guam'],
  ['gw', 'Guinea-Bissau'],
  ['gy', 'Guyana'],
  ['hk', 'Hong Kong'],
  ['hm', 'Heard Island and McDonald Islands'],
  ['hn', 'Honduras'],
  ['hr', 'Croatia'],
  ['ht', 'Haiti'],
  ['hu', 'Hungary'],
  ['id', 'Indonesia'],
  ['ie', 'Ireland'],
  ['il', 'Israel'],
  ['im', 'Isle of Man'],
  ['in', 'India'],
  ['io', 'British Indian Ocean Territory'],
  ['iq', 'Iraq'],
  ['ir', 'Iran'],
  ['is', 'Iceland'],
  ['it', 'Italy'],
  ['je', 'Jersey'],
  ['jm', 'Jamaica'],
  ['jo', 'Jordan'],
  ['jp', 'Japan'],
  ['ke', 'Kenya'],
  ['kg', 'Kyrgyzstan'],
  ['kh', 'Cambodia'],
  ['ki', 'Kiribati'],
  ['km', 'Comoros'],
  ['kn', 'Saint Kitts and Nevis'],
  ['kp', 'North Korea'],
  ['kr', 'South Korea'],
  ['kw', 'Kuwait'],
  ['ky', 'Cayman Islands'],
  ['kz', 'Kazakhstan'],
  ['la', 'Laos'],
  ['lb', 'Lebanon'],
  ['lc', 'Saint Lucia'],
  ['li', 'Liechtenstein'],
  ['lk', 'Sri Lanka'],
  ['lr', 'Liberia'],
  ['ls', 'Lesotho'],
  ['lt', 'Lithuania'],
  ['lu', 'Luxembourg'],
  ['lv', 'Latvia'],
  ['ly', 'Libya'],
  ['ma', 'Morocco'],
  ['mc', 'Monaco'],
  ['md', 'Moldova'],
  ['me', 'Montenegro'],
  ['mf', 'Saint Martin (French part)'],
  ['mg', 'Madagascar'],
  ['mh', 'Marshall Islands'],
  ['mk', 'North Macedonia'],
  ['ml', 'Mali'],
  ['mm', 'Myanmar'],
  ['mn', 'Mongolia'],
  ['mo', 'Macao'],
  ['mp', 'Northern Mariana Islands'],
  ['mq', 'Martinique'],
  ['mr', 'Mauritania'],
  ['ms', 'Montserrat'],
  ['mt', 'Malta'],
  ['mu', 'Mauritius'],
  ['mv', 'Maldives'],
  ['mw', 'Malawi'],
  ['mx', 'Mexico'],
  ['my', 'Malaysia'],
  ['mz', 'Mozambique'],
  ['na', 'Namibia'],
  ['nc', 'New Caledonia'],
  ['ne', 'Niger'],
  ['nf', 'Norfolk Island'],
  ['ng', 'Nigeria'],
  ['ni', 'Nicaragua'],
  ['nl', 'Netherlands'],
  ['no', 'Norway'],
  ['np', 'Nepal'],
  ['nr', 'Nauru'],
  ['nu', 'Niue'],
  ['nz', 'New Zealand'],
  ['om', 'Oman'],
  ['pa', 'Panama'],
  ['pe', 'Peru'],
  ['pf', 'French Polynesia'],
  ['pg', 'Papua New Guinea'],
  ['ph', 'Philippines'],
  ['pk', 'Pakistan'],
  ['pl', 'Poland'],
  ['pm', 'Saint Pierre and Miquelon'],
  ['pn', 'Pitcairn'],
  ['pr', 'Puerto Rico'],
  ['ps', 'Palestine, State of'],
  ['pt', 'Portugal'],
  ['pw', 'Palau'],
  ['py', 'Paraguay'],
  ['qa', 'Qatar'],
  ['re', 'Réunion'],
  ['ro', 'Romania'],
  ['rs', 'Serbia'],
  ['ru', 'Russian Federation'],
  ['rw', 'Rwanda'],
  ['sa', 'Saudi Arabia'],
  ['sb', 'Solomon Islands'],
  ['sc', 'Seychelles'],
  ['sd', 'Sudan'],
  ['se', 'Sweden'],
  ['sg', 'Singapore'],
  ['sh', 'Saint Helena, Ascension and Tristan da Cunha'],
  ['si', 'Slovenia'],
  ['sj', 'Svalbard and Jan Mayen'],
  ['sk', 'Slovakia'],
  ['sl', 'Sierra Leone'],
  ['sm', 'San Marino'],
  ['sn', 'Senegal'],
  ['so', 'Somalia'],
  ['sr', 'Suriname'],
  ['ss', 'South Sudan'],
  ['st', 'Sao Tome and Principe'],
  ['sv', 'El Salvador'],
  ['sx', 'Sint Maarten (Dutch part)'],
  ['sy', 'Syria'],
  ['sz', 'Eswatini'],
  ['tc', 'Turks and Caicos Islands'],
  ['td', 'Chad'],
  ['tf', 'French Southern Territories'],
  ['tg', 'Togo'],
  ['th', 'Thailand'],
  ['tj', 'Tajikistan'],
  ['tk', 'Tokelau'],
  ['tl', 'Timor-Leste'],
  ['tm', 'Turkmenistan'],
  ['tn', 'Tunisia'],
  ['to', 'Tonga'],
  ['tr', 'Türkiye'],
  ['tt', 'Trinidad and Tobago'],
  ['tv', 'Tuvalu'],
  ['tw', 'Taiwan'],
  ['tz', 'Tanzania'],
  ['ua', 'Ukraine'],
  ['ug', 'Uganda'],
  ['um', 'United States Minor Outlying Islands'],
  ['us', 'United States'],
  ['uy', 'Uruguay'],
  ['uz', 'Uzbekistan'],
  ['va', 'Holy See (Vatican City State)'],
  ['vc', 'Saint Vincent and the Grenadines'],
  ['ve', 'Venezuela'],
  ['vg', 'Virgin Islands, British'],
  ['vi', 'Virgin Islands, U.S.'],
  ['vn', 'Vietnam'],
  ['vu', 'Vanuatu'],
  ['wf', 'Wallis and Futuna'],
  ['ws', 'Samoa'],
  ['ye', 'Yemen'],
  ['yt', 'Mayotte'],
  ['za', 'South Africa'],
  ['zm', 'Zambia'],
  ['zw', 'Zimbabwe'],
];

const BY_CODE: ReadonlyMap<string, string> = new Map(ISO_COUNTRIES);
const BY_NAME: ReadonlyMap<string, string> = new Map(
  ISO_COUNTRIES.map(([code, name]) => [normalise(name), code]),
);
/** Names people write that the short names above do not cover. */
const COMMON_NAMES: Readonly<Record<string, string>> = {
  uk: 'gb',
  'great britain': 'gb',
  england: 'gb',
  usa: 'us',
  america: 'us',
  'united states of america': 'us',
  uae: 'ae',
  holland: 'nl',
  'the netherlands': 'nl',
  turkey: 'tr',
  turkiye: 'tr',
  'south korea': 'kr',
  'republic of korea': 'kr',
  china: 'cn',
  'viet nam': 'vn',
  russia: 'ru',
  iran: 'ir',
};

function normalise(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

/** The English name of a country code, or null when the code is not on the list. */
export function countryName(code: string): string | null {
  return BY_CODE.get(code.toLowerCase()) ?? null;
}

/** Whether the code (any case) is on the list. */
export function isCountryCode(code: string): boolean {
  return BY_CODE.has(code.toLowerCase());
}

/**
 * The lower case code a country of origin value stands for, or null when it cannot be told. A
 * value is an option code of the list (`au`, `AU`) or, for a definition still holding free text,
 * the English name or a common spelling of it. Nothing is guessed from a part of a text.
 */
export function countryCodeOf(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed === '') return null;
  if (/^[A-Za-z]{2}$/u.test(trimmed) && BY_CODE.has(trimmed.toLowerCase())) {
    return trimmed.toLowerCase();
  }
  const key = normalise(trimmed);
  return BY_NAME.get(key) ?? COMMON_NAMES[key] ?? null;
}

/** The value of the country list that says a product comes from more than one country. */
export const MULTIPLE_COUNTRIES = 'multiple';
const MULTIPLE_COUNTRIES_LABEL = 'Multiple countries';

/** One value of the country list, in the shape of a select definition's option. */
export interface CountryListOption {
  readonly code: string;
  readonly labels: { readonly [locale: string]: string };
  readonly active: true;
  readonly position: number;
}

/**
 * The values of the country of origin list (core group plan, phase 3): every ISO 3166-1 code in
 * the order of its English name, then {@link MULTIPLE_COUNTRIES}. Each label is the country's name
 * in each locale of the Market from the runtime's locale data (`Intl.DisplayNames`), and the
 * English short name of the list where the locale data has none. "Multiple countries" has no
 * locale data: it is English in every locale until an admin translates it in the attribute
 * editor. Labels are written once, at the conversion; an admin edits them like any value.
 */
export function countryListOptions(locales: readonly string[]): readonly CountryListOption[] {
  const namers = locales.map((locale) => {
    try {
      return [
        locale,
        new Intl.DisplayNames([locale], { type: 'region', fallback: 'none' }),
      ] as const;
    } catch {
      return [locale, null] as const;
    }
  });
  const byName = [...ISO_COUNTRIES].sort(([, a], [, b]) => a.localeCompare(b, 'en'));
  const countries = byName.map(([code, english], position): CountryListOption => {
    const labels: Record<string, string> = {};
    for (const [locale, namer] of namers) {
      const named = namer?.of(code.toUpperCase());
      labels[locale] = named !== undefined && named.trim() !== '' ? named.trim() : english;
    }
    return { code, labels, active: true, position };
  });
  const multiple: CountryListOption = {
    code: MULTIPLE_COUNTRIES,
    labels: Object.fromEntries(locales.map((locale) => [locale, MULTIPLE_COUNTRIES_LABEL])),
    active: true,
    position: countries.length,
  };
  return [...countries, multiple];
}

/**
 * The words for a country of origin whose free text holds a bare code of the list ("au",
 * "multiple"), as an import may write it before the attribute becomes the list; any other text is
 * returned as it is. With a `locale`, a country is named in that language from the runtime's locale
 * data (as {@link countryListOptions} does), and in English where it has none.
 */
export function originText(text: string, locale = 'en'): string {
  const code = text.toLowerCase();
  if (code === MULTIPLE_COUNTRIES) return MULTIPLE_COUNTRIES_LABEL;
  const english = countryName(code);
  if (english === null || languageOf(locale) === 'en') return english ?? text;
  try {
    const names = new Intl.DisplayNames([locale], { type: 'region', fallback: 'none' });
    return names.of(code.toUpperCase())?.trim() || english;
  } catch {
    return english;
  }
}

/** Texts people write for a product of several countries. */
const MULTIPLE_NAMES: ReadonlySet<string> = new Set([
  'multiple',
  'multiple countries',
  'various',
  'various countries',
  'several countries',
  'mixed',
]);

/**
 * The value of the country list a country of origin stored as free text stands for, or null:
 * the country code through {@link countryCodeOf}, or {@link MULTIPLE_COUNTRIES} for "Multiple
 * countries" and its common spellings. The suggestion a seller confirms on the next draft.
 */
export function countryListValueOf(text: string): string | null {
  return countryCodeOf(text) ?? (MULTIPLE_NAMES.has(normalise(text)) ? MULTIPLE_COUNTRIES : null);
}
