# Claim words per language

The claim check (`hasClaimWordIn`, `packages/shared-kernel/src/claim-words.ts`) looks for a
certification, religious or diet claim in a translation. A claim that the English does not make is
refused; a claim that the English makes waits for a second person (ADR-0057 decision 8). This page
records what is checked for a language before it can be published (ADR-0068 decision 1).

- The lists are in `claim-words-by-language.ts` beside the check, and the tested examples in
  `claim-words-by-language.spec.ts`. The table shows the main spellings, not every ending.
- All languages share one list, so a claim written in another language is seen too. Chinese and Hindi have
  more words of their own (`claim-words-chinese-hindi.ts`), read only for a translation into that language.
- "Ordinary words" are exceptions of one language: they hold the letters of a claim and mean
  something else. Each needs the context that makes it ordinary; in any other context the word stays
  a claim. They are matched only as they are spelled, and only for translations. The guards of model
  output (`hasClaimWord`, ADR-0019 R1) use the full list with no exception, and still refuse Chinese,
  Hindi, Korean and Japanese text whole.
- **Texts that a seller writes** (`hasClaimWordInSellerText`, `claim-words-seller-text.ts`): the name of a follower gift and a discount
  code. Nobody approves them first, and a claim can be hidden on purpose, so this check is the strictest and takes no exception: words
  glued together (GETCERTIFIED), a sign inside a word of any script (할.랄), a number or a capital behind a word (BIO10), "approved"
  inside a code, tayyib, the own lists of Chinese and Hindi, and plain Persian and Arabic phrases (بدون خوک, هدية معتمدة). Not for
  translations or model output, where it would refuse ordinary words of a long text. Known to pass there: short words glued to
  others (GETBIO, ECOFOOD), names of certifying bodies that the Market's terms do not hold, "without" of other languages glued to a food
  (OHNESCHWEIN), some paraphrases (بی الکل, لا يحتوي على الخنزير), and a digit inside a word that is not Latin (清1真).
- "Confirmed", "verified" and "approved" are no claims in any of these languages. Korean 인증 and
  Japanese 認証 mean both "certification" and "authentication": on its own the word is a claim, with
  a sign-in word (see below) it is not. A translator whose "verified" is refused uses
  확인됨 or 確認済み.

| Claim                                       | zh                   | hi                                     | ru                                             | it                                        | fil                         |
| ------------------------------------------- | -------------------- | -------------------------------------- | ---------------------------------------------- | ----------------------------------------- | --------------------------- |
| halal                                       | 清真, 哈拉尔         | हलाल                                   | халяль, халал                                  | halal                                     | halal                       |
| haram                                       | 哈拉姆               | हराम                                   | харам                                          | haram                                     | haram                       |
| kosher                                      | 犹太洁食, 洁食       | कोशर                                   | кошер                                          | kosher                                    | kosher                      |
| organic                                     | 有机, 绿色食品       | ऑर्गेनिक, जैविक                        | органический, органик, эко, био, экологический | biologico, bio, ecologico                 | organiko                    |
| vegan                                       | 纯素, 全素           | वीगन, वेगन                             | веган                                          | vegano                                    | vegan                       |
| vegetarian                                  | 素食, 吃素           | शाकाहारी, निरामिष                      | вегетарианский, постное (блюдо)                | vegetariano                               | vegetaryan                  |
| plant based                                 | 植物基, 植物性       | पौधों पर आधारित                        | на растительной основе                         | a base vegetale                           | gawa sa halaman             |
| gluten, coeliac                             | 麸质, 乳糜泻         | ग्लूटेन, सीलिएक                        | глютен, целиак                                 | glutine, celiaci                          | gluten                      |
| free of (pork, alcohol, milk, nuts, eggs …) | 不含, 无, 零, 0%     | मुक्त, रहित, फ्री, बिना, के बिना, नहीं | без, не содержит, нет, 0%, безалкогольный      | senza, privo di, non contiene, analcolico | walang, hindi naglalaman ng |
| allergy                                     | 过敏, 致敏           | एलर्जी                                 | аллерг                                         | allergeni                                 | alerhiya                    |
| certified, certificate                      | 认证, 证书, 持证     | प्रमाणित, प्रमाणपत्र, सर्टिफाइड        | сертифицировано, сертификат                    | certificato                               | sertipikado, sertipiko      |
| accredited                                  | 认可机构             | मान्यता प्राप्त                        | аккредитованный                                | (ente) accreditato                        | akreditado                  |
| Muslim, Islamic, Sharia                     | 穆斯林, 伊斯兰, 教法 | मुस्लिम, इस्लामी, शरिया                | мусульманский, исламский, шариат               | musulmano, islamico, sciaria              | muslim, islamiko            |
| ritual slaughter                            | 宗教屠宰             | ज़बीहा, ज़िबह                          | ритуальный убой, забиха                        | macellazione rituale                      | ritwal na pagkatay          |
| fair trade                                  | 公平贸易             | फेयर ट्रेड                             | справедливая торговля                          | commercio equo                            | patas na kalakalan          |
| fish, seafood, nuts free                    | 不含鱼, 无虾         | मछली रहित, काजू मुक्त                  | без рыбы, без креветок                         | senza pesce, senza nocciole               | walang isda                 |
| non-GMO                                     | 非转基因             | गैर-जीएमओ                              | без ГМО                                        | senza OGM                                 | non-GMO                     |

| Claim                                       | ms                                     | de                                      | el                              | ko                                   | ja                                             |
| ------------------------------------------- | -------------------------------------- | --------------------------------------- | ------------------------------- | ------------------------------------ | ---------------------------------------------- |
| halal                                       | halal                                  | halal, helal                            | χαλάλ                           | 할랄, 하랄                           | ハラール, ハラル                               |
| haram                                       | haram                                  | haram                                   | χαράμ                           | 하람                                 | ハラーム                                       |
| kosher                                      | kosher                                 | koscher, glatt koscher                  | κόσερ                           | 코셔                                 | コーシャ                                       |
| organic                                     | organik                                | Bio, Biofleisch, ökologisch, organisch  | βιολογικό, οικολογικό, οργανικό | 유기농, 오가닉, 무농약               | 有機, オーガニック, 無農薬                     |
| vegan                                       | vegan                                  | vegan                                   | βίγκαν, φυτοφαγικό              | 비건                                 | ビーガン, ヴィーガン                           |
| vegetarian                                  | vegetarian, sayuran sahaja             | vegetarisch                             | χορτοφαγικό, νηστίσιμο          | 채식                                 | ベジタリアン, 菜食                             |
| plant based                                 | berasaskan tumbuhan                    | pflanzenbasiert, auf pflanzlicher Basis | φυτικής προέλευσης              | 식물성, 식물 기반                    | 植物由来, プラントベース                       |
| gluten, coeliac                             | gluten, seliak                         | gluten, Zöliakie                        | γλουτένη, κοιλιοκάκη            | 글루텐, 셀리악                       | グルテン, セリアック                           |
| free of (pork, alcohol, milk, nuts, eggs …) | tanpa, bebas, tiada, tidak mengandungi | ohne, -frei, kein, enthält kein         | χωρίς, δεν περιέχει, μη         | 없음, 무첨가, 불포함, 프리, 무알코올 | 不使用, 不含, 無添加, フリー, なし, 含みません |
| allergy                                     | alahan, alergen                        | Allergene                               | αλλεργιογόνα                    | 알레르기, 알러지                     | アレルギー, アレルゲン                         |
| certified, certificate                      | diperakui, sijil, (produk) disahkan    | zertifiziert, Zertifikat                | πιστοποιημένο, πιστοποιητικό    | 인증, 인증서                         | 認証, 認定, 証明書                             |
| accredited                                  | bertauliah, ditauliah                  | akkreditiert                            | διαπιστευμένος                  | 인증 (기관)                          | 認定                                           |
| Muslim, Islamic, Sharia                     | Muslim, Islam, syariah                 | muslimisch, islamisch, Scharia          | μουσουλμανικό, ισλαμικό, σαρία  | 무슬림, 이슬람, 샤리아               | ムスリム, イスラム, シャリア                   |
| ritual slaughter                            | sembelih                               | geschächtet                             | τελετουργική σφαγή              | 자비하, 종교 도축                    | ザビハ, 宗教的屠畜                             |
| fair trade                                  | perdagangan adil                       | fairer Handel, Fairtrade                | δίκαιο εμπόριο                  | 공정무역                             | フェアトレード                                 |
| fish, seafood, nuts free                    | tanpa ikan, tanpa udang                | ohne Fisch, ohne Walnüsse               | χωρίς ψάρι, χωρίς αμύγδαλα      | 생선 없음, 새우 없음                 | 魚不使用, えび不使用                           |
| non-GMO                                     | bukan GMO                              | gentechnikfrei, ohne Gentechnik         | μη μεταλλαγμένο                 | 비유전자변형, 무GMO                  | 遺伝子組み換えでない                           |

## Ordinary words, and where they are no claim

| Language | Word                                           | No claim when                                                                                                                                                                                                                                                                                                                                        |
| -------- | ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ms       | disahkan (confirmed)                           | after pesanan, pembayaran, bayaran, bayaran balik, e-mel, alamat, akaun, nombor telefon, tempahan, penghantaran or kata laluan; or the whole text. Always a claim before patuh, sebagai or selamat, and before oleh unless penjual, pembeli, anda or kami follows                                                                                    |
| ms       | disahkan (verified, confirmed)                 | in these whole phrases, from the start of a sentence to its end: pembeli, pembelian or identiti (also after hanya or seorang), semua or setiap pembeli; "ulasan oleh pembeli", "(tunjukkan) saya sebagai pembeli". Only "boleh menulis ulasan" may follow; one line break ends no sentence. With any other word before or after it, it stays a claim |
| ms       | susunan (order of a list)                      | always                                                                                                                                                                                                                                                                                                                                               |
| fil      | ako (I, me)                                    | always, except beside a joining sign or before "friendly" ("ako-friendly"). One reading of the check takes an a for an e, and "eko" is a claim                                                                                                                                                                                                       |
| it       | accredito, accrediteremo                       | always                                                                                                                                                                                                                                                                                                                                               |
| it       | accreditato (credited)                         | after rimborso, importo, somma, pagamento, credito, bonifico or saldo; or before "sul conto", "sul saldo", "sulla carta" and the like                                                                                                                                                                                                                |
| it       | olio, brodo, grasso, fibra vegetale            | always                                                                                                                                                                                                                                                                                                                                               |
| el       | πιστοποίηση (authentication)                   | with δύο παραγόντων, δύο βημάτων, χρήστη, λογαριασμού or email; "κωδικός πιστοποίησης" at the end of a phrase                                                                                                                                                                                                                                        |
| hi       | प्रमाणित करें / हो गया (authenticate) | after खाता, ईमेल, फ़ोन नंबर, पहचान, when the phrase ends there or goes on with signing in |
| zh       | 认证 (authentication)                          | after a sign-in word: 身份, 实名, 邮箱, 邮件, 手机, 电话, 短信, 账号, 账户, 登录, 用户, 密码, 两步, 双重, 双因素, 多因素, 二次, 人脸, 指纹, 支付, 银行卡, and only when the phrase ends there or goes on with signing in; 认证码, 认证成功 and 认证失败 at the start of a phrase; 有机玻璃 (acrylic) and 高清真彩 (HD true colour) always                                                                                                                                     |
| ko       | 인증 (authentication)                          | after a sign-in word: 본인, 이메일, 메일, 휴대폰, 전화번호, 계정, 신원, 문자, 카드, 결제, 비밀번호, 로그인, 얼굴, 생체, 지문, 사용자, 패스키, 2단계, 이중, 다중; 인증번호, 인증 코드 and the like at the start of a phrase; 인증 앱, 인증 방법                                                                                                       |
| ko       | 식물성 기름, 오일, 유지 (vegetable oil)        | always                                                                                                                                                                                                                                                                                                                                               |
| ja       | 認証 (authentication)                          | after a sign-in word: 本人, メール, 電話, SMS, 携帯, ログイン, ユーザー, アカウント, パスワード, パスキー, カード, 生体, 顔, 指紋, 二段階, 二要素, 多要素; 認証コード, 認証番号 and the like at the start of a phrase; 認証アプリ                                                                                                                    |
| ja       | 身分証明書, 本人証明書, 在籍証明書, 植物性油脂 | always                                                                                                                                                                                                                                                                                                                                               |

In Greek, Hindi, Chinese, Korean and Japanese a text that also names a food, a product, a producer or a
certifying body (双重认证牛肉), or holds three digits together (認証番号 No.12345), gets no exception at all;
in Malay neither does a text that names a certifying body. The names are in `CERTIFIED_THINGS`.

"看清真相" (see the truth), "有机会" (have a chance), "所有机构" (all institutions) and "ハラルド" (a name)
are never claims.

## Checked

| Language | How | Date |
| --- | --- | --- |
| fa, ar | the project owner's own languages, with the first languages (ADR-0057) | December 2026 |
| zh, hi | two separate AI readings with sources, tests, security review; **no native reader yet** | 2026-12-30 |
| ru, it, fil, ms, de, el, ko, ja | not yet | |

### The two readings of Chinese and Hindi
Two readers worked without seeing each other. Each wrote false claims as a careless translator or a dishonest
seller would, and ordinary texts of a shop, and ran them through the check. All texts are tests
(`apps/api/test/claim-words-readings.json`), also the ones that still pass.

| | zh | hi |
| --- | --- | --- |
| False claims written | 687 | 662 |
| Passed before | 381 | 349 |
| Pass now | 22 | 12 |
| Ordinary texts written | 267 | 204 |
| Refused now without need | 15 | 6 |

The new words were chosen with these texts at hand, so a fresh text passes more often than the table says.
**The security review wrote its own texts on 30 December 2026**, before it had seen the lists:

| | zh | hi |
| --- | --- | --- |
| False claims written | 124 | 122 |
| Passed before | 29 | 43 |
| Pass now | 4 | 6 |
| Ordinary texts written | 60 | 60 |
| Refused without need | 1 | 0 |

It found one hole (认证应用, the sign-in app, also reads "certified and used in"), which is closed, and it
**approved zh and hi as covered on 30 December 2026**, on the condition of that repair.

The check is one of three controls: a person approves every text, and a certificate badge never comes from a
translation (ADR-0019 R1). On the 11,963 Chinese and the 11,963 Hindi drafts of 30 December 2026 the new words refuse
no text of the site, the mails or the pages that the old ones let through.

**Known to pass:** a pun or a wrong sign for 清真 (氵青真), a comma inside the word, an indirect claim ("first choice if you do not
eat pork"), "FSSAI approved" (approved is no claim here), and claims that the English check does not know either: cruelty free,
no additives, plant protein, for diabetics, Ramadan. The last group is added to every language together or not at all
(FE-20261230-claim-words-second-group).

**Sources read.** Chinese: the organic certification measures (gov.cn), GB 7718-2025 with its official questions and answers
(scjgj.quanzhou.gov.cn), the halal food rules of Linxia and Xinjiang (faolex.fao.org), the coeliac and halal leaflets of the
Victorian health department (heas.health.vic.gov.au), the allergen leaflet of Hong Kong (cfs.gov.hk). Hindi: the national organic
programme (APEDA), the vegan food rules of 2022 (FSSAI, gazette), the coeliac leaflet of Coeliac Australia, the healthy eating
guide of NSW Health, a British council's allergen list. Not found or not readable: GB/T 19630, the Chinese Islamic
Association, FSSAI's pages in Hindi and an Indian halal body. Words without a source are the readers' own knowledge.

## Before a language's `claimWordsCovered` turns `true`

1. Two separate readings as above, their false claims and ordinary texts in the tests, the sources and what still passes on
   this page.
2. The security review says that it is enough.
3. The worker of the release that turns the flag judges every stored row of the language again, and the
   publish gate waits for it ([notes.md](notes.md), "Claim words judged again"). Nothing has to be written for it.

A native reader reads this page in the later review of the flagged texts ([notes.md](notes.md), "Needs human review").

## The words of the certificate types in seller texts

This is another check: `matchClaimTerms` of `certification` reads what sellers and admins write about a product. It
uses the claim terms and the names of the Market's certificate types, in every language, on every text.

- **Claim terms** are phrases on the page of a type. For twelve languages AI wrote them
  (`config/certification-seed/languages/<language>.json`); no native reader has seen them yet. `addTypeLanguage` of
  the certification facade writes them on the types. A text in a language can be saved in a fixed list only when every type has terms
  in it.
- **The bare name** (`claim-name-matcher.ts`): «وگن» alone is a claim, «ناوگان» (fleet) is not. It is found as a whole word;
  in Arabic also with a prefix; in Chinese and Japanese anywhere, after checked-in ordinary phrases such as 有机会 (have a chance)
  are taken out. A name in Latin letters is left to the claim terms, because "Bio" is also a text about a shop.
- The live warning while a seller types knows the claim terms only. The check on save is the one that counts.

Tried on 30 December 2026 on the fixed lists of the twelve languages and on site, mail and page drafts in Persian,
Arabic, Chinese and Hindi (about 40,000 texts): only texts that name a certificate were found.

**Known to pass:** a name with its letters apart («و گ ن»), a Persian name with an ending written on it («وگنه»), a Korean
name behind another word (완전비건), other spellings that no term lists (كوشير), and German "Bio" before a food that no term lists, "Bioobst"
among them (FE-20261230-german-bio-claim-words). **Known to be refused without need:** a few Chinese phrases that hold
有机 or 清真 by chance (水清真好), and a type whose name a person wrote in Latin letters in such a language is found by its claim terms only.
