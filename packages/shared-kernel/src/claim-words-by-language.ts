/**
 * The claim words of the languages of ADR-0068, and the ordinary words of a language that only look
 * like one. `claim-words.ts` builds its patterns from these lists; nothing else imports this file.
 * What each word means, and which native reader has checked a list: docs/modules/languages/claim-words.md.
 *
 * The Cyrillic, Greek and Latin lists are written as people write them; `plainLetters` turns them
 * into the form `foldForClaims` leaves ("й" is "и", "ή" is "η").
 */

/** A pattern source with its accents and marks removed, as the fold removes them from a text. */
function plainLetters(source: string): string {
  return source.normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC');
}

const START = String.raw`(?<!\p{L})`;
const END = String.raw`(?![\p{L}\p{N}])`;
/** The rest of a declined word, bounded so that a long run of letters cannot backtrack far. */
const TAIL = String.raw`\p{L}{0,30}`;
/** "0%", but not the end of "10%" or "13,0%". */
const ZERO = String.raw`(?<![\p{N},.])0[,.]?0?[\s]?%`;

/** Word starts: any ending may follow. */
export const EUROPEAN_STEMS: readonly string[] = [
  // Russian.
  'халяль',
  'органичн',
  'эколог',
  'экопрод',
  'биопрод',
  'биолог',
  'вегетар',
  'безглютен',
  'аллерг',
  'гипоаллерг',
  'целиак',
  'аккредит',
  'мусульман',
  'ислам',
  'шариат',
  'кашрут',
  'забих',
  'дабих',
  'без(?:алкогол|лактоз|молоч|мясн|свин|орех|яичн|сахар)',
  // Greek.
  'πιστοποι',
  'διαπιστευ(?:μεν|σ)',
  'οργανικ',
  'οικολογικ',
  'βιγκαν',
  'βεγκαν',
  'βιγκεν',
  'χορτοφαγ',
  'φυτοφαγ',
  'νηστισιμ',
  'κοσερ',
  'κασερ',
  'γλουτεν',
  'κοιλιοκακ',
  '(?:υπο|αντι)?αλλεργ',
  'μουσουλμαν',
  'ισλαμ',
  'αναλκοολ',
  // Italian.
  'analcolic',
  'delattosat',
  'equosolidal',
  'sciaria',
  // Filipino.
  'sertipik',
  'akredit',
  'aler(?:hi|dyi|dye|hen)',
  'islamik',
  // Malay.
  'syaria',
  'syarak',
  'bertauliah',
  'seliak',
  // German.
  'akkredit',
  'organisch',
  'scharia',
  'pflanzenbasiert',
  'gentechnikfrei',
  'bio-?(?:fleisch|milch|gemuse|obst|eier|brot|kost|laden|produkt|lebensmittel|siegel|qualitat|huhn|hahnchen|rind|lamm|wein|zertif)',
].map(plainLetters);

/** Whole words, too short or too common as a start of other words. */
export const EUROPEAN_WORDS: readonly string[] = ['эко', 'парве', 'χαραμ', 'σαρια', 'islam'].map(
  plainLetters,
);

/** Food words for the "free of" patterns `claim-words.ts` already has for Latin-script languages. */
export const LATIN_FOODS: readonly string[] = [
  // Italian.
  'uov',
  'noci',
  'frutta[\\s-]+(?:a|in)[\\s-]+guscio',
  'arachid',
  'latticin',
  'strutto',
  'soia',
  'sesamo',
  'frumento',
  'zuccher',
  'crostace',
  'pesc[ei]',
  'gamber',
  'nocciol',
  'mandorl',
  // German.
  'soja',
  'weizen',
  'sesam',
  'zucker',
  'erdnuss',
  'erdnusse',
  'haselnuss',
  'mandel',
  'krebstier',
  'fisch',
  'garnele',
  'walnuss',
  'cashew',
  // Malay.
  'arak',
  'gandum',
  'soya',
  'bijan',
  'udang',
  'krustasea',
  'kerang(?!k)',
  'gula(?!i)',
  'ikan',
];

const RUSSIAN_FOODS = String.raw`(?:свин|алкогол|спирт|этанол|желатин|рыб|кревет|миндал|кешью|животн${TAIL}[\s-]+(?:компонент|ингредиент|продукт|жир|происхожд)|лактоз|молок|молоч|орех|арахис|яиц|яйц|мяс|со[еи]в|сои${END}|пшениц|кунжут|глютен|клейковин|моллюск|ракообразн|морепродукт|сахар|жир|гмо${END})`;
const GREEK_FOODS = String.raw`(?:χοιριν|γουρουν|αλκοολ|οινοπνευμ|ζελατιν|λακτοζ|γαλα${END}|γαλακτ|ξηρ(?:ους|ων|οι)[\s-]+καρπ|καρυδ|φιστικ|αραχιδ|α[υβ]γ(?:ο|α|ου|ων)${END}|ζωικ|ψαρι|γαριδ|αμυγδαλ|καρκινοειδ|κρεασ|κρεατ|σογια|σιταρ|σουσαμ|οστρακ|ζαχαρ|λιπαρ|γλουτεν|γμο${END}|μεταλλαγμεν|γενετικ)`;
const FILIPINO_FOODS = String.raw`(?:baboy|alak|alkohol|alcohol|gatas|itlog|mani|karne|toyo|hipon|gelatin|laktosa|lactose|nuts|trigo|linga|asukal|mantika|taba|gluten|dairy|isda|GMO)(?:ng)?${END}`;
const ITALIAN_FOODS = String.raw`(?:maial|suin|porc|alcol|alcool|gelatin|lattos|latte|latticin|uov|noci|frutta|arachid|carn|strutto|soia|sesamo|frumento|zuccher|crostace|glutin|ogm|allergen|pesc[ei]${END}|gamber|nocciol|mandorl|(?:ingredienti|prodotti|componenti|derivati)[\s-]+(?:di[\s-]+origine[\s-]+)?animal)`;

/** Whole phrases, each with its own boundaries. */
export const EUROPEAN_PHRASES: readonly string[] = [
  // Russian.
  String.raw`${START}(?:без|ноль|не[\s-]+(?:содерж|использу)${TAIL}|свобод${TAIL}[\s-]+от|${ZERO})[\s-]+(?:(?:добавлени|добавок|след|содержани|примес|как(?:их|ого)-либо|люб)${TAIL}[\s-]+){0,2}${RUSSIAN_FOODS}`,
  // "Нет мяса в корзине" is an empty basket; "нет свинины" is said of a product.
  String.raw`${START}нет[\s-]+(?:свин|алкогол|спирт|желатин|лактоз|глютен)`,
  String.raw`${START}(?:свин|алкогол|желатин|лактоз|глютен)${TAIL}[\s-]+нет${END}`,
  String.raw`${START}на[\s-]+растительн${TAIL}[\s-]+основе`,
  String.raw`${START}растительн${TAIL}[\s-]+(?:молок|мяс|сыр)`,
  String.raw`${START}растительн${TAIL}[\s-]+происхожд`,
  String.raw`${START}постн${TAIL}[\s-]+(?:блюд|продукт|меню|ед[аы])`,
  String.raw`${START}ритуальн${TAIL}[\s-]+(?:убо|забо)`,
  String.raw`${START}справедлив${TAIL}[\s-]+торгов`,
  // Greek.
  String.raw`${START}(?:χωρις|διχως|ανευ|μηδεν|δεν[\s-]+περιεχ${TAIL}|ελευθερ${TAIL}(?:[\s-]+απο)?|απαλλαγμεν${TAIL}[\s-]+απο|${ZERO})[\s-]+(?:(?:προσθηκη|προσθετ|ιχνη|καθολου)${TAIL}[\s-]+){0,2}${GREEK_FOODS}`,
  String.raw`${START}μη[\s-]+(?:αλκοολ|γενετικ|μεταλλαγμεν)`,
  String.raw`${START}φυτικ${TAIL}[\s-]+(?:βασ|προελευσ)`,
  String.raw`${START}φυτικ${TAIL}[\s-]+(?:γαλα|κρεασ|τυρι)${END}`,
  String.raw`${START}(?:τελετουργικ|θρησκευτικ)${TAIL}[\s-]+σφαγ`,
  String.raw`${START}δικαι${TAIL}[\s-]+εμπορι`,
  // Italian.
  String.raw`${START}(?:senza|zero|priv[oaie][\s-]+di|non[\s-]+contien[ei]|non[\s-]+contengono|assenza[\s-]+di|esente[\s-]+da|esenti[\s-]+da|non)[\s-]+(?:(?:ne|aggiunta[\s-]+di|tracce[\s-]+di|carne[\s-]+di)[\s-]+)?${ITALIAN_FOODS}`,
  String.raw`${START}(?:commercio[\s-]+equo|equo[\s-]+e[\s-]+solidal)`,
  String.raw`${START}base[\s-]+vegetale`,
  String.raw`${START}macellazione[\s-]+(?:rituale|religiosa)`,
  // Filipino.
  String.raw`${START}(?:wala(?:ng)?(?:[\s-]+itong)?|(?:hindi|di)[\s-]+(?:ito[\s-]+)?(?:naglalaman|nagtataglay)[\s-]+ng|libre[\s-]+sa|ligtas[\s-]+sa|${ZERO})[\s-]+(?:(?:halo(?:ng)?|sangkap(?:[\s-]+na)?|anumang|kahit[\s-]+anong|idinagdag[\s-]+na|dagdag[\s-]+na|karneng)[\s-]+){0,2}${FILIPINO_FOODS}`,
  String.raw`${START}(?:hindi|di)[\s-]+alkohol`,
  String.raw`${START}(?:batay|gawa|mula)[\s-]+sa[\s-]+halaman`,
  String.raw`${START}patas[\s-]+na[\s-]+kalakalan`,
  String.raw`${START}(?:ritwal|relihiyos[oa])${TAIL}[\s-]+(?:na[\s-]+)?pagkatay`,
  // Malay.
  String.raw`${START}(?:tidak|tak)[\s-]+beralkohol`,
  String.raw`${START}(?:tanpa|tiada|bebas|tidak[\s-]+mengandungi?)[\s-]+(?:(?:sebarang|apa-apa|bahan|sumber|hasil|daripada)[\s-]+){1,2}(?:babi|khinzir|alkohol|haiwan|arak|gelatin|kacang|susu|telur|gluten)`,
  String.raw`${START}(?:berasaskan|asas|berasas)[\s-]+tumbuh`,
  String.raw`${START}perdagangan[\s-]+adil`,
  String.raw`${START}(?:bukan|tanpa|bebas|tiada)[\s-]+gmo${END}`,
  // German.
  String.raw`${START}(?:auf[\s-]+)?(?:pflanzlicher[\s-]+basis|pflanzenbasis)${END}`,
  String.raw`${START}ohne[\s-]+gentechnik`,
  String.raw`${START}(?:ohne|frei[\s-]+von|keine?n?)[\s-]+tierisch`,
  String.raw`${START}rituell${TAIL}[\s-]+(?:ge)?schlacht`,
  String.raw`${START}fair(?:er|em|en)?[\s-]+(?:handel|gehandelt)`,
].map(plainLetters);

// ---- Scripts that need their marks, or have no spaces ------------------------------------------

/** Letters of the scripts whose words are read by `SCRIPT_CLAIMS`. */
export const MARKED_SCRIPTS = String.raw`\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Devanagari}`;

const HINDI_START = String.raw`(?<![\p{L}\p{M}])`;
const HINDI_END = String.raw`(?![\p{L}\p{M}])`;
const HINDI_FOODS = String.raw`(?:सूअर|सुअर|पोर्क|[अएऐ]ल्कोह[ॉो]?ल|शराब|मदिरा|जिलेटिन|जेलेटिन|लैक्टोज|लेक्टोज|दूध|डेयरी|मेवा|मेवे|मेवों|नट्स|नट|मूंगफली|अंडा|अंडे|अंडों|अण्डा|अण्डे|मांस|मीट|सोया|गेहूं|तिल|शेलफिश|चीनी|शक्कर|शुगर|वसा|चर्बी|ग्लूटेन|काजू|बादाम|अखरोट|मछली|झींगा|जीएमओ|GMO)`;
const HINDI_OF = String.raw`(?:[\s-]+(?:का|के|की|से)(?:[\s-]+(?:मांस|मीट|दूध|चर्बी))?)?`;

const CHINESE_FOODS = String.raw`(?:[猪豬]|酒精|乙醇|明胶|乳糖|牛奶|奶|乳制品|乳|坚果|花生|鸡蛋|蛋|肉(?!眼)|大豆|小麦|芝麻|贝类|甲壳|海鲜|鱼|魚|虾|核桃|腰果|杏仁|酒(?![店吧家席窝])|糖(?!果)|脂肪|[麸麩]|转基因|过敏|动物)`;

const KOREAN_FOODS = String.raw`(?:돼지고기|돼지|돈육|돈지|알코올|알콜|젤라틴|유당|락토스|우유|유제품|견과류?|땅콩|계란|달걀|난류|고기|육류|대두|참깨|갑각류|조개류?|생선|새우|밀가루|호두|아몬드|캐슈넛?|동물성|설탕|글루텐|GMO|유전자\s?변형\p{L}{0,4}|(?<!\p{L})(?:술|밀|콩|라드|주류))`;

const JAPANESE_FOODS = String.raw`(?:豚肉|豚|ポク|ラド|アルコル|酒精|酒|ゼラチン|乳糖|ラクトス|乳製品|牛乳|乳|ミルク|ナッツ|落花生|ピナッツ|卵|玉子|たまご|肉|大豆|小麦|ゴマ|ごま|胡麻|甲殻類|エビ|カニ|貝類?|砂糖|糖質|糖(?!果)|グルテン|魚介?類?|えび|海老|かに|蟹|くるみ|クルミ|アモンド|そば|動物性(?:原料|原材料|成分|食品)?)`;

/**
 * Claim words in the form `foldMarkedScripts` leaves: Devanagari without the nukta and with one
 * nasal sign, Japanese without the long-vowel sign, no spaces between Chinese or Japanese signs.
 */
export const SCRIPT_CLAIMS: readonly string[] = [
  // Hindi.
  'हलाल',
  `${HINDI_START}हराम`,
  'को[शष][ेै]?र',
  `${HINDI_START}(?:वीगन|वेगन|विगन|वीगान)`,
  'शाकाहार',
  'निरामिष',
  '[ऑआओअ]र्[गग][ेै]निक',
  'जैविक',
  'प्रमाणित',
  'प्रमाणन',
  String.raw`प्रमाण[\s-]*पत्र`,
  'सर्टिफ',
  String.raw`मान्यता[\s-]+प्राप्त`,
  'ग्ल[ूु]ट[ेै]?न',
  'सीलि[एअय]क',
  '[एअऐ]लर्ज',
  'मुस्लिम|मुसलमान|मुसलिम',
  'इस्लाम',
  'शर[िी]य',
  'जब[ीि]ह',
  `${HINDI_START}जिबह`,
  String.raw`झटका[\s-]+(?:मांस|मीट)`,
  String.raw`फेयर[\s-]*ट्रेड`,
  String.raw`गैर[\s-]*(?:जीएमओ|GMO|अल्कोहल|एल्कोहल|मादक)`,
  String.raw`(?:पौधों|पौधे|पौधा|पादप|वनस्पति)(?:[\s-]+पर)?[\s-]*आधारित`,
  String.raw`प्लांट[\s-]*बेस्ड`,
  String.raw`${HINDI_START}${HINDI_FOODS}${HINDI_OF}[\s-]*(?:मुक्त|रहित|फ्री|के[\s-]+बिना|(?:(?:शामिल|मौजूद)[\s-]+)?नहीं)${HINDI_END}`,
  String.raw`${HINDI_START}(?:बिना|शून्य)[\s-]+(?:किसी[\s-]+)?${HINDI_FOODS}${HINDI_END}`,
  // Chinese, with the traditional signs of the same words. "看清真相" (see the truth) and
  // "所有机构" (all institutions) hold the signs of halal and organic, and are neither.
  '清真(?!(?<=[看认分辨查弄搞说澄]清真)[相假伪正实的])',
  '哈拉(?:尔|勒|里|姆|认证|食品)|哈俩里',
  '犹太认证|犹太教|洁食|潔食|可食认证',
  '(?<![所没拥具现])有[机機](?![会會器构型票场关密]|制(?!品)|化(?!肥)|的に)',
  '绿色食品|无公害',
  '(?<![元生因毒酵激尿养菌色维绿卜])素食',
  '(?:纯|全)素(?![材质颜人养])',
  '吃素|斋食|蔬食|维根',
  '植物[基肉]|植物性|素肉',
  '认证|認證|证书|證書|持证',
  '认可(?:机构|证书|资质)',
  '麸质|麩質|谷蛋白|麦胶|乳糜泻',
  '过敏|過敏|致敏',
  '穆斯林|伊斯兰|伊斯蘭|回教|沙里亚|教法',
  '(?:宗教|仪式|礼仪)屠宰',
  '公平贸易|非转基因',
  `(?:不含|[无無]|未含|零|没有|不添加|未添加|不加|不使用|不带|非)(?:任何|有|添加){0,2}${CHINESE_FOODS}`,
  `${CHINESE_FOODS}(?:含量)?为[零0]`,
  String.raw`(?<![\p{N},.])0[\s]?%?[\s]?${CHINESE_FOODS}`,
  // Korean.
  String.raw`(?:할|하)[\s-]?랄(?!\p{Script=Hangul}?라)`,
  String.raw`(?<!\p{L})하람(?=\s?(?:식품|음식|육류)|[^\p{L}]|$)`,
  '코셔|코쉐르|카슈루트',
  '(?<![준소장설경수])비건',
  '채식|베지테리언|베저테리언|비거니즘',
  '식물성',
  String.raw`식물[\s-]*기반`,
  '유기농|유기가공|오가닉|무농약',
  '인증',
  '글루텐|셀리악',
  '알레르기|알레르겐|알러지|알러젠|알레르겐',
  '무슬림|모슬렘|이슬람|회교|샤리아',
  '자비하|다비하',
  String.raw`(?:의식|종교적?|율법)[\s-]*도[축살]`,
  String.raw`공정[\s-]*무역`,
  '무알코올|무알콜|논알코올|논알콜|비알코올|비알콜|무설탕|무지방|무당(?!벌레)|무유당|무글루텐|락토프리|슈가프리',
  String.raw`(?:비|무|논)[\s-]*(?:GMO|유전자[\s-]*변형)`,
  String.raw`${KOREAN_FOODS}(?:[\s-]*(?:성분|원료|재료))?[이가을를은는도]?[\s-]*(?:프리|무첨가|불포함|없[는음이습]|미함유|미포함|무함유|제로|free|(?:들어[\s-]*있지|들어가지|포함하지|포함되지|함유하지|첨가하지|사용하지|넣지|쓰지)[\s-]*않|안[\s-]*(?:들어|쓰|넣))`,
  // Japanese.
  'ハラル(?!ド)|はらる|ハラム(?![ァ-ヺ])',
  'コシャ|コシェル|カシェル',
  '(?:ビ|ヴィ|ベ)ガン',
  '(?:ベ|ヴェ)ジタリアン|菜食|精進料理',
  '植物由来|プラントベス',
  'オガニック|無農薬|特別栽培',
  '認証|認定|証明書',
  'グルテン|セリアック',
  'アレルギ|アレルゲン',
  'ムスリム|モスレム|イスラム|シャリア|ザビハ',
  '(?:宗教|儀式)的?(?:な)?(?:屠畜|屠殺|と畜)',
  'フェアトレド',
  '非遺伝子組|遺伝子組み?換えでは?ない|ノンGMO',
  'ノン(?:アルコル|ミルク|オイル)|無アルコル|無乳糖|無糖|無脂肪|ノンアル',
  `${JAPANESE_FOODS}(?:粉|エキス|由来(?:の)?)?(?:成分|原料|原材料)?(?:不使用|不含|無添加|フリ(?!マ|ズ)|なし|無し|抜き|ゼロ|0%|(?:[をはがも]|は一切|を一切)?(?:含まない|含まず|含まれない|含まれません|含みません|使用しない|使用しません|使用せず|使わない|使いません|使わず|(?:含まれて|含んで|使用して|使って|入って)(?:い|お)(?:ません|りません|ない|らず)))`,
];

// ---- Ordinary words of one language ------------------------------------------------------------

/** What an order site confirms; the word "disahkan" beside anything else stays a claim. */
const MALAY_CONFIRMED =
  '(?:pesanan|pembayaran|bayaran|bayaran balik|e-mel|emel|alamat|akaun|nombor telefon|tempahan|penghantaran|kata laluan)';
const MALAY_BETWEEN = '(?:(?:anda|ini|saya|telah|sudah|belum|tidak|berjaya)\\s+){0,3}';
/**
 * "Verified buyer", "verified purchase", an identity that is confirmed. Malay leaves out "by" and puts
 * the owner behind the thing, so words before or after can make a certificate of it ("Produk pembeli
 * disahkan", "Pembelian disahkan mufti"). Only these whole phrases count, from the start of a sentence
 * to its end; anything else stays a claim.
 */
const MALAY_SENTENCE = '(?:^|[.!?]\\s+|\\n\\s*\\n)\\s*';
const MALAY_VERIFIED =
  `${MALAY_SENTENCE}(?:["“(]?(?:(?:hanya|seorang)\\s+)?(?:pembeli|pembelian|identiti)` +
  '|(?:semua|setiap)\\s+pembeli' +
  '|ulasan\\s+oleh\\s+pembeli' +
  '|(?:tunjukkan\\s+)?saya\\s+sebagai\\s+["“]?pembeli)';
/** The end of the text or a sentence. One line break is none: a page may show it as a space. */
const MALAY_VERIFIED_END =
  '(?=(?:\\s+boleh\\s+menulis\\s+ulasan)?["”)]?(?:\\s*$|[.!?]["”)]?(?:\\s|$)|\\s*\\n\\s*\\n))';
const ITALIAN_MONEY = '(?:rimborso|importo|somma|pagamento|credito|bonifico|saldo)';
const ITALIAN_ACCOUNT = '(?:conto|saldo|credito|portafoglio|carta)';

const CHINESE_SIGN_IN =
  '(?:身份|身分|实名|邮箱|邮件|手机|手机号|电话|短信|账号|账户|帐户|登录|用户|密码|两步|两步式|二步|双重|双因素|多因素|二次|人脸|指纹|支付|银行卡|3D)';
const KOREAN_SIGN_IN =
  '(?:본인|이메일|메일|휴대폰|휴대전화|휴대폰 번호|전화번호|전화|계정|신원|문자|SMS|카드|결제|비밀번호|비밀번호 기반|로그인|얼굴|생체|지문|사용자|패스키|OTP|2단계|두 단계|이단계|이중|다중|다단계)';
const JAPANESE_SIGN_IN =
  '(?:本人|メール|メールアドレス|電話|電話番号|SMS|携帯|ログイン|ユーザー|アカウント|パスワード|パスワードによる|パスキー|カード|生体|顔|指紋|二段階|2段階|二要素|2要素|多要素|3Dセキュア)';
/** Three digits together: the number of a certificate ("認証番号 No.12345"), not a code to type. */
const NUMBER = String.raw`\p{N}{3}`;

/**
 * What a certificate is given to, who gives it, or its number. A text that names one gets no
 * exception at all: in most of these languages one word means "certified" and "signed in".
 */
export const CERTIFIED_THINGS: Readonly<Record<string, readonly string[]>> = {
  ms: ['jakim|sirim|muis|majlis|jabatan|badan|agensi|lembaga'],
  el: [NUMBER, 'προϊόν', 'προϊόντ', 'τρόφιμ', 'κρέα', 'φάρμα', 'εργοστάσι', 'εστιατόρι', 'σφαγεί'],
  hi: [
    NUMBER,
    'मांस',
    'मीट',
    'चिकन',
    'उत्पाद',
    'खाद्य',
    'भोजन',
    'कारख',
    'फ़ैक्ट',
    'फैक्ट',
    'खेत',
    'रेस्त',
    'संस्था',
  ],
  zh: [NUMBER, '[肉牛羊猪豬鸡鱼虾蛋奶米菜食餐厨厂农牧屠店]', '产品', '商品', '机构', '供应商'],
  ko: [
    NUMBER,
    '고기|닭|소시지|식품|음식|식당|레스토랑|제품|상품|공장|농장|농산|목장|도축|도살|업체|매장|기관|마크',
  ],
  ja: [
    NUMBER,
    '[肉牛羊豚鶏魚卵乳米菜食屠]',
    '製品|商品|工場|農場|農園|牧場|店|機関|マーク|レストラン|チキン',
  ],
};

/**
 * Words and phrases of one language that hold the letters of a claim and mean something else, by
 * language code. Each names the context that makes it ordinary (an order, money, signing in), so an
 * unknown context stays a claim. They are matched as the language spells them, never folded, so a
 * disguised spelling is not let through. Only the translation check uses them; the guards of model
 * output take no exception.
 */
export const ORDINARY_WORDS: Readonly<Record<string, readonly string[]>> = {
  // "Confirmed": an order, a payment, an address; or the whole text, as a status.
  ms: [
    `(?<=(?<!\\p{L})${MALAY_CONFIRMED}\\s+${MALAY_BETWEEN})disahkan(?!\\p{L})(?!\\s+(?:patuh|sebagai|selamat)(?!\\p{L}))(?!\\s+oleh\\s+(?!(?:penjual|pembeli|anda|kami)(?!\\p{L})))`,
    `(?<=${MALAY_VERIFIED}\\s+${MALAY_BETWEEN})disahkan${MALAY_VERIFIED_END}`,
    String.raw`^\s*disahkan[.!]?\s*$`,
    String.raw`(?<!\p{L})susunan(?!\p{L})`,
  ],
  // "I, me": one of the readings of the check takes an a for an e, and "eko" is a claim. Beside a
  // joining sign, or before "friendly", it may be that claim disguised ("ako-friendly").
  fil: [
    String.raw`(?<![\p{L}\p{M}\p{N}\p{Pd}_/&+−⁃])ako(?![\p{L}\p{M}\p{N}]|\s*[\p{Pd}_/&+−⁃]|(?:\s+|[\p{P}\p{S}\p{Cf}]+)friendly)`,
  ],
  // "Credited" (money put on an account); "vegetable oil" and "vegetable stock".
  it: [
    String.raw`(?<!\p{L})accredit(?:o|eremo)(?!\p{L})`,
    `(?<=(?<!\\p{L})${ITALIAN_MONEY}\\s+(?:(?:è|verrà|sarà|viene|stato|stata|già|non|ancora)\\s+){0,3})accreditat[oa](?!\\p{L})(?!\\s+(?:da|dal|dalla|dall)(?!\\p{L}))`,
    `(?<!\\p{L})accreditat[oaie](?= (?:sul|nel|al|sulla) (?:(?:tuo|tua|suo|sua|mio|mia) )?${ITALIAN_ACCOUNT}(?!\\p{L}))`,
    String.raw`(?<!\p{L})(?:oli[oi]|brod[oi]|grass[oi]|fibr[ae])\s+vegetal[ei](?!\p{L})`,
  ],
  // Signing in: "certification" and "authentication" are one word in the languages below.
  el: [
    String.raw`(?<!\p{L})πιστοποίησης?\s+(?:δύο\s+παραγόντων|(?:σε\s+)?δύο\s+βημάτων|σε\s+δύο\s+βήματα|χρήστη|λογαριασμού|email)(?!\p{L})`,
    String.raw`(?<!\p{L})κωδικ(?:ός|ού|ό)\s+πιστοποίησης(?!\p{L})(?!\s+\p{L})`,
  ],
  hi: [
    String.raw`(?<=(?<![\p{L}\p{M}])(?:खाता|खाते|ईमेल|फ़ोन नंबर|फोन नंबर|पहचान)\s+(?:को\s+|की\s+)?)प्रमाणित(?=\s+(?:करें|करना|हो|किया|नहीं)(?![\p{L}\p{M}]))`,
  ],
  zh: [
    `${CHINESE_SIGN_IN}认证`,
    String.raw`(?<!\p{L})认证(?:码|成功|失败|和授权)`,
    '(?:输入|获取|发送)认证码',
    '基于密码的认证',
  ],
  ko: [
    String.raw`(?<!\p{L})${KOREAN_SIGN_IN}(?:이|가|을|를|은|는)?\s?인증`,
    String.raw`(?<!\p{L}\s{0,2})인증\s?(?:번호|코드|메일|이메일|링크|문자|요청|실패|시간|기한|오류|토큰|키)`,
    String.raw`인증\s?(?:앱|방법|수단|공급자)`,
    String.raw`(?<=(?<!\p{L})(?:새|받은|보낸|자리)\s)인증\s?(?:번호|코드)`,
    String.raw`(?<!\p{L}\s{0,2})인증(?:이 필요|에 실패|에 성공|을 완료할 수 없)`,
    String.raw`식물성\s?(?:기름|오일|유지|식용유)`,
  ],
  ja: [
    `(?<![\\p{Script=Han}\\p{Script=Katakana}ー])${JAPANESE_SIGN_IN}(?:の|を|が)?認証`,
    `(?<![\\p{L}ー])認証(?:コード|番号|メール|キー|方法|方式|手段|リンク|トークン|エラー|が必要|してください|に失敗|に成功|を完了でき)`,
    '認証(?:アプリ|プロバイダー)',
    `(?<=桁の|新しい)認証(?:コード|番号)`,
    '身分証明書|本人証明書|在籍証明書',
    '植物性油脂',
  ],
};
