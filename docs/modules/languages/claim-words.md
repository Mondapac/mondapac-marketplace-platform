# Claim words per language

The claim check (`hasClaimWordIn`, `packages/shared-kernel/src/claim-words.ts`) looks for a
certification, religious or diet claim in a translation. A claim that the English does not make is
refused; a claim that the English makes waits for a second person (ADR-0057 decision 8). This page is
what a **native reader** checks for their language before it can be published (ADR-0068 decision 1).

- The lists are in `claim-words-by-language.ts` beside the check, and the tested examples in
  `claim-words-by-language.spec.ts`. The table shows the main spellings, not every ending.
- All languages share one list, so a claim written in another language is seen too.
- "Ordinary words" are exceptions of one language: they hold the letters of a claim and mean
  something else. They are matched only as they are spelled, and only for translations. The guards of
  model output (`hasClaimWord`, ADR-0019 R1) use the full list with no exception, and still refuse
  Chinese, Hindi, Korean and Japanese text whole.
- "Confirmed", "verified" and "approved" are no claims in any of these languages. Korean 인증 and
  Japanese 認証 mean both "certification" and "authentication": on its own the word is a claim, with
  a sign-in word (email, code, two-step) it is not. A translator whose "verified" is refused uses
  확인됨 or 確認済み.

| Claim | zh | hi | ru | it | fil |
|---|---|---|---|---|---|
| halal | 清真, 哈拉尔 | हलाल | халяль, халал | halal | halal |
| haram | 哈拉姆 | हराम | харам | haram | haram |
| kosher | 犹太洁食, 洁食 | कोशर | кошер | kosher | kosher |
| organic | 有机, 绿色食品 | ऑर्गेनिक, जैविक | органический, органик, эко, био, экологический | biologico, bio, ecologico | organiko |
| vegan | 纯素, 全素 | वीगन, वेगन | веган | vegano | vegan |
| vegetarian | 素食, 吃素 | शाकाहारी, निरामिष | вегетарианский, постное (блюдо) | vegetariano | vegetaryan |
| plant based | 植物基, 植物性 | पौधों पर आधारित | на растительной основе | a base vegetale | gawa sa halaman |
| gluten, coeliac | 麸质, 乳糜泻 | ग्लूटेन, सीलिएक | глютен, целиак | glutine, celiaci | gluten |
| free of (pork, alcohol, milk, nuts, eggs …) | 不含, 无, 零, 0% | मुक्त, रहित, फ्री, बिना, के बिना, नहीं | без, не содержит, нет, 0%, безалкогольный | senza, privo di, non contiene, analcolico | walang, hindi naglalaman ng |
| allergy | 过敏, 致敏 | एलर्जी | аллерг | allergeni | alerhiya |
| certified, certificate | 认证, 证书, 持证 | प्रमाणित, प्रमाणपत्र, सर्टिफाइड | сертифицировано, сертификат | certificato | sertipikado, sertipiko |
| accredited | 认可机构 | मान्यता प्राप्त | аккредитованный | (ente) accreditato | akreditado |
| Muslim, Islamic, Sharia | 穆斯林, 伊斯兰, 教法 | मुस्लिम, इस्लामी, शरिया | мусульманский, исламский, шариат | musulmano, islamico, sciaria | muslim, islamiko |
| ritual slaughter | 宗教屠宰 | ज़बीहा, ज़िबह | ритуальный убой, забиха | macellazione rituale | ritwal na pagkatay |
| fair trade | 公平贸易 | फेयर ट्रेड | справедливая торговля | commercio equo | patas na kalakalan |
| non-GMO | 非转基因 | गैर-जीएमओ | без ГМО | senza OGM | non-GMO |
| **Ordinary words** | 双重认证, 认证码, 有机会, 所有机构, 看清真相, 植物油 | प्रमाणित करें, वनस्पति तेल | (none) | accreditato (sul conto), olio vegetale | halalan (election) |

| Claim | ms | de | el | ko | ja |
|---|---|---|---|---|---|
| halal | halal | halal, helal | χαλάλ | 할랄, 하랄 | ハラール, ハラル |
| haram | haram | haram | χαράμ | 하람 | ハラーム |
| kosher | kosher | koscher, glatt koscher | κόσερ | 코셔 | コーシャ |
| organic | organik | bio, ökologisch, organisch | βιολογικό, οικολογικό, οργανικό | 유기농, 오가닉, 무농약 | 有機, オーガニック, 無農薬 |
| vegan | vegan | vegan | βίγκαν, φυτοφαγικό | 비건 | ビーガン, ヴィーガン |
| vegetarian | vegetarian, sayuran sahaja | vegetarisch | χορτοφαγικό, νηστίσιμο | 채식 | ベジタリアン, 菜食 |
| plant based | berasaskan tumbuhan | pflanzenbasiert, auf pflanzlicher Basis | φυτικής προέλευσης | 식물성, 식물 기반 | 植物由来, プラントベース |
| gluten, coeliac | gluten, seliak | gluten, Zöliakie | γλουτένη, κοιλιοκάκη | 글루텐, 셀리악 | グルテン, セリアック |
| free of (pork, alcohol, milk, nuts, eggs …) | tanpa, bebas, tiada, tidak mengandungi | ohne, -frei, kein, enthält kein | χωρίς, δεν περιέχει, μη | 없음, 무첨가, 불포함, 프리, 무알코올 | 不使用, 不含, 無添加, フリー, なし, 含みません |
| allergy | alahan, alergen | Allergene | αλλεργιογόνα | 알레르기, 알러지 | アレルギー, アレルゲン |
| certified, certificate | diperakui, sijil, (produk) disahkan | zertifiziert, Zertifikat | πιστοποιημένο, πιστοποιητικό | 인증, 인증서 | 認証, 認定, 証明書 |
| accredited | bertauliah, ditauliah | akkreditiert | διαπιστευμένος | 인증 (기관) | 認定 |
| Muslim, Islamic, Sharia | Muslim, Islam, syariah | muslimisch, islamisch, Scharia | μουσουλμανικό, ισλαμικό, σαρία | 무슬림, 이슬람, 샤리아 | ムスリム, イスラム, シャリア |
| ritual slaughter | sembelih | geschächtet | τελετουργική σφαγή | 자비하, 종교 도축 | ザビハ, 宗教的屠畜 |
| fair trade | perdagangan adil | fairer Handel, Fairtrade | δίκαιο εμπόριο | 공정무역 | フェアトレード |
| non-GMO | bukan GMO | gentechnikfrei, ohne Gentechnik | μη μεταλλαγμένο | 비유전자변형, 무GMO | 遺伝子組み換えでない |
| **Ordinary words** | (pesanan) disahkan | glatt (smooth) | πιστοποίηση δύο παραγόντων | 이메일 인증, 인증번호, 식물성 기름 | 二段階認証, 認証コード, 植物油 |

## Checked by a native reader

| Language | Reader | Date |
|---|---|---|
| zh, hi, ru, it, fil, ms, de, el, ko, ja | not yet | |

## Before a language's `claimWordsCovered` turns `true`

1. A native reader has checked the two tables above and tried the check on their own examples.
2. The same change judges every stored row of the language again, because a row is judged only when
   it is saved or approved (register: `FE-20261225-language-claim-rejudge`).
