import { loadBadgeArtworkKeys } from '../infrastructure/badge-artwork-keys';
import type { MarketId } from '@mondapac/shared-kernel';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { SeededType } from '../application/ports/type-seed';
import { loadFileTypeSeeds } from '../infrastructure/seed/file-type-seed';
import { ZZ_CERTIFICATION_TYPES } from '../infrastructure/seed/zz.types.seed';
import {
  assertSecondAdmin,
  classifyTypeRevision,
  isCertificationTypeCode,
  publicationOf,
  typeRevisionDiff,
  validateTypeRevision,
  type TypeRevisionContent,
} from './type-revision';

const base = (over: Partial<TypeRevisionContent> = {}): TypeRevisionContent => ({
  verificationMode: 'THIRD_PARTY_DOCUMENT',
  requiresIssuerRegistry: true,
  requiresDocument: true,
  requiresExpiry: true,
  defaultBasis: 'SELLER_REQUIRED',
  autoApproveSelfDeclaration: false,
  badgeIconKey: 'seal',
  locales: {
    en: {
      name: 'Halal',
      customerDescription: 'Certified.',
      claimTerms: ['halal', 'halal certified'],
    },
    ar: { name: 'حلال', customerDescription: 'معتمد', claimTerms: ['حلال'] },
  },
  ...over,
});
const LOCALES = ['en', 'ar'];

// A synthetic Market: other locales, a self-declared type.
const zz = (over: Partial<TypeRevisionContent> = {}): TypeRevisionContent => ({
  verificationMode: 'SELF_DECLARATION',
  requiresIssuerRegistry: false,
  requiresDocument: false,
  requiresExpiry: false,
  defaultBasis: 'NOT_APPLICABLE',
  autoApproveSelfDeclaration: true,
  badgeIconKey: 'leaf',
  locales: {
    zz: { name: 'Zed', customerDescription: 'Zed pure.', claimTerms: ['zedpure', 'зед чисто'] },
  },
  ...over,
});

// The checked-in badge artwork list (config/certification-badge-artwork/keys.json).
const KEYS = loadBadgeArtworkKeys();

describe('type code', () => {
  it('accepts the pattern and rejects the rest', () => {
    expect(isCertificationTypeCode('halal')).toBe(true);
    expect(isCertificationTypeCode('zed-pure')).toBe(true);
    for (const bad of ['', 'H', 'Halal', '1abc', 'a', 'a'.repeat(33), 'a b', 5, null]) {
      expect(isCertificationTypeCode(bad)).toBe(false);
    }
  });
});

describe('validateTypeRevision', () => {
  it('accepts an Arabic-script term under en-AU, the only supported locale (C4)', () => {
    const content = base({
      locales: {
        'en-AU': {
          name: 'Halal',
          customerDescription: 'Certified.',
          claimTerms: ['halal', 'حلال'],
        },
      },
    });
    expect(validateTypeRevision(content, ['en-AU'], null, KEYS).ok).toBe(true);
  });

  it('accepts a complete revision for both Market fixtures', () => {
    expect(validateTypeRevision(base(), LOCALES, null, KEYS).ok).toBe(true);
    expect(validateTypeRevision(zz(), ['zz'], null, KEYS).ok).toBe(true);
  });

  const problems = (
    c: TypeRevisionContent,
    locales = LOCALES,
    prev: TypeRevisionContent | null = null,
  ) => {
    const r = validateTypeRevision(c, locales, prev, KEYS);
    return r.ok ? [] : r.error.map((p) => p.code);
  };

  it('refuses a changed verification mode (H1)', () => {
    expect(problems(zz(), ['zz'], base({ locales: zz().locales }))).toContain(
      'type.verification-mode-immutable',
    );
  });

  it('refuses auto-approve outside SELF_DECLARATION', () => {
    expect(problems(base({ autoApproveSelfDeclaration: true }))).toContain(
      'type.auto-approve-needs-self-declaration',
    );
  });

  it('refuses a default that is not SELLER_REQUIRED or NOT_APPLICABLE', () => {
    expect(problems(base({ defaultBasis: 'SELLER_OR_MANUFACTURER' as never }))).toContain(
      'type.default-basis-invalid',
    );
  });

  it('refuses locales outside the Market and missing ones', () => {
    const c = base({ locales: { en: base().locales.en!, fr: base().locales.en! } });
    expect(problems(c)).toEqual(
      expect.arrayContaining(['type.locale-not-supported', 'type.locale-missing']),
    );
  });

  it('accepts texts in a Draft language without requiring them (languages module, ADR-0057)', () => {
    const en = base().locales.en!;
    const allowed = ['en', 'ar', 'fa'];
    // Required: the default only. Arabic and Persian are Draft: allowed, never required.
    expect(validateTypeRevision(base(), ['en'], null, KEYS, allowed).ok).toBe(true);
    expect(validateTypeRevision(base({ locales: { en } }), ['en'], null, KEYS, allowed).ok).toBe(
      true,
    );
    const unknown = validateTypeRevision(
      base({ locales: { en, fr: en } }),
      ['en'],
      null,
      KEYS,
      allowed,
    );
    expect(unknown.ok ? [] : unknown.error.map((p) => p.code)).toContain(
      'type.locale-not-supported',
    );
  });

  it('refuses markup, control characters and empty text', () => {
    const l = (name: string, terms: string[] = ['halal']) => ({
      en: { name, customerDescription: 'ok', claimTerms: terms },
      ar: base().locales.ar!,
    });
    expect(problems(base({ locales: l('<b>x</b>') }))).toContain('type.text-invalid');
    expect(problems(base({ locales: l('  ') }))).toContain('type.text-invalid');
    expect(problems(base({ locales: l('ok', ['ha\u0000lal']) }))).toContain('type.text-invalid');
    expect(problems(base({ locales: l('ok', ['']) }))).toContain('type.text-invalid');
  });

  it('refuses claim terms the matcher cannot use or that match almost everything (Hassan M1)', () => {
    const withTerm = (term: string): TypeRevisionContent =>
      base({
        locales: {
          en: { ...base().locales.en!, claimTerms: ['halal', term] },
          ar: base().locales.ar!,
        },
      });
    for (const bad of ['\u200b1', ' - ', '!!!', '\u0301', '\u0640', '\u202e', 'ーー', 'e', 'ab']) {
      expect([bad, problems(withTerm(bad))]).toEqual([bad, expect.any(Array)]);
      expect(problems(withTerm(bad)).length).toBeGreaterThan(0);
    }
    expect(problems(withTerm('abc'))).toEqual([]);
    const zzBad = zz({ locales: { zz: { ...zz().locales.zz!, claimTerms: ['зд'] } } });
    expect(problems(zzBad, ['zz'])).toContain('type.claim-term-unmatchable');
  });

  it('refuses bidi, format and line-separator characters in texts (Hassan L1)', () => {
    for (const bad of ['Halal \u202eedivorp', 'Ha\u200blal', 'a\u2028b', 'a\u2029b']) {
      const c = base({
        locales: {
          en: { ...base().locales.en!, name: bad },
          ar: base().locales.ar!,
        },
      });
      expect(problems(c)).toContain('type.text-invalid');
    }
  });

  it('refuses terms padded by leet punctuation, and invisible or blank text (Hassan M1, L1)', () => {
    const withTerm = (term: string): TypeRevisionContent =>
      base({
        locales: {
          en: { ...base().locales.en!, claimTerms: ['halal', term] },
          ar: base().locales.ar!,
        },
      });
    for (const bad of ['a!!', 'a $$', 'a ##', 'a@@', '1 !!', 'à!!']) {
      expect([bad, problems(withTerm(bad)).length > 0]).toEqual([bad, true]);
    }
    for (const bad of ['\u3164', '\uffa0', '\u2800', 'Hal\u034fal', 'a\u0301\u0302\u0303\u0304b']) {
      const c = base({
        locales: { en: { ...base().locales.en!, name: bad }, ar: base().locales.ar! },
      });
      expect([bad, problems(c).length > 0]).toEqual([bad, true]);
    }
  });

  it('keeps the zero-width non-joiner Persian and Arabic need', () => {
    const fa = zz({
      locales: {
        zz: {
          name: 'می\u200cخواهم',
          customerDescription: 'نیم\u200cفاصله',
          claimTerms: ['می\u200cخواهم'],
        },
      },
    });
    expect(problems(fa, ['zz'])).toEqual([]);
  });

  it('refuses a revision with no claim term in any locale (Hassan)', () => {
    const none = base({
      locales: {
        en: { ...base().locales.en!, claimTerms: [] },
        ar: { ...base().locales.ar!, claimTerms: [] },
      },
    });
    expect(problems(none)).toEqual(['type.claim-terms-missing']);
    const zzNone = zz({ locales: { zz: { ...zz().locales.zz!, claimTerms: [] } } });
    expect(problems(zzNone, ['zz'])).toEqual(['type.claim-terms-missing']);
    // One locale with terms is enough; the other may stay empty.
    const one = base({
      locales: { en: base().locales.en!, ar: { ...base().locales.ar!, claimTerms: [] } },
    });
    expect(problems(one)).toEqual([]);
  });

  it('refuses a sparse term list (holes are not terms)', () => {
    const sparse = base({
      locales: {
        en: { ...base().locales.en!, claimTerms: new Array<string>(1) },
        ar: { ...base().locales.ar!, claimTerms: [] },
      },
    });
    expect(problems(sparse)).toContain('type.text-invalid');
  });

  it('refuses a bad icon key', () => {
    expect(problems(base({ badgeIconKey: '<svg>' }))).toContain('type.badge-icon-invalid');
  });

  it('does not trip on prototype-named locales', () => {
    expect(
      problems(
        base({
          locales: JSON.parse('{"__proto__":{}, "en":null}') as TypeRevisionContent['locales'],
        }),
      ),
    ).toContain('type.locale-missing');
  });
});

describe('classifyTypeRevision', () => {
  it('treats a first revision as not relaxing, with terms changed', () => {
    expect(classifyTypeRevision(null, base())).toEqual({
      relaxations: [],
      claimTermsChanged: true,
    });
  });

  it('publishes a tightening or text-only revision at once', () => {
    const next = base({ requiresDocument: true });
    const c = classifyTypeRevision(base(), next);
    expect(c).toEqual({ relaxations: [], claimTermsChanged: false });
    expect(publicationOf(c)).toBe('publish-now');
  });

  it.each([
    ['auto-approve-enabled', zz({ autoApproveSelfDeclaration: false }), zz()],
    ['document-no-longer-required', base(), base({ requiresDocument: false })],
    ['issuer-registry-no-longer-required', base(), base({ requiresIssuerRegistry: false })],
    ['expiry-no-longer-required', base(), base({ requiresExpiry: false })],
    ['default-basis-relaxed', base({ defaultBasis: 'NOT_APPLICABLE' }), base()],
  ] as const)('flags %s as a relaxation', (code, prev, next) => {
    const c = classifyTypeRevision(prev, next);
    expect(c.relaxations).toContain(code);
    expect(publicationOf(c)).toBe('pending-second-admin');
  });

  it('does not flag the tightening direction of the same settings', () => {
    expect(classifyTypeRevision(base({ requiresDocument: false }), base()).relaxations).toEqual([]);
    expect(
      classifyTypeRevision(base(), base({ defaultBasis: 'NOT_APPLICABLE' })).relaxations,
    ).toEqual([]);
  });

  it('flags a removed term and a dropped locale, and a smaller vocabulary on ZZ (Hassan C2)', () => {
    const fewer = base({
      locales: { en: { ...base().locales.en!, claimTerms: ['halal'] }, ar: base().locales.ar! },
    });
    expect(classifyTypeRevision(base(), fewer)).toEqual({
      relaxations: ['claim-term-removed'],
      claimTermsChanged: true,
    });
    const noAr = base({ locales: { en: base().locales.en! } });
    expect(classifyTypeRevision(base(), noAr).relaxations).toContain('locale-dropped');
    const zzFewer = zz({
      locales: { zz: { ...zz().locales.zz!, claimTerms: ['zedpure'] } },
    });
    expect(classifyTypeRevision(zz(), zzFewer).relaxations).toEqual(['claim-term-removed']);
  });

  it('takes a new name for a removed term where the claim check looks for the name', () => {
    const named = (name: string, claimTerms: readonly string[] = ['گواهی وگن']) =>
      base({ locales: { ...base().locales, fa: { ...base().locales.en!, name, claimTerms } } });
    expect(classifyTypeRevision(named('وگن'), named('گیاهی'))).toEqual({
      relaxations: ['claim-term-removed'],
      claimTermsChanged: true,
    });
    expect(
      typeRevisionDiff(named('وگن'), named('گیاهی')).find((entry) => entry.path === 'names.fa'),
    ).toMatchObject({ relaxes: true });
    // The old name stays a claim term: it is still found, and the new one is found too.
    const kept = named('گیاهی', ['گواهی وگن', 'وگن']);
    expect(classifyTypeRevision(named('وگن'), kept)).toEqual({
      relaxations: [],
      claimTermsChanged: true,
    });
    expect(
      typeRevisionDiff(named('وگن'), kept).find((entry) => entry.path === 'names.fa'),
    ).toMatchObject({ relaxes: false });
    // A vowel sign makes another word in Hindi. A Latin name is no claim word by itself.
    expect(classifyTypeRevision(named('वीगन'), named('वेगन')).relaxations).toEqual([
      'claim-term-removed',
    ]);
    expect(classifyTypeRevision(named('Vegan'), named('Plant')).relaxations).toEqual([]);
    // A term in Chinese signs is read less widely than the name was (有機 is found by the name only).
    expect(
      classifyTypeRevision(named('有机'), named('Organic', ['گواهی وگن', '有机'])).relaxations,
    ).toEqual(['claim-term-removed']);
    // A dropped language whose name was looked for: the texts are read again.
    expect(classifyTypeRevision(named('وگن', []), base()).claimTermsChanged).toBe(true);
  });

  it('refuses a name that every shop text holds, where the claim check looks for the name', () => {
    const fa = base({
      locales: { ...base().locales, fa: { ...base().locales.en!, name: 'محصول تازه' } },
    });
    const all = Object.keys(fa.locales);
    // Persian as a Published language, and as a Draft one.
    for (const supported of [all, all.filter((locale) => locale !== 'fa')]) {
      expect(validateTypeRevision(fa, supported, null, [fa.badgeIconKey], all)).toMatchObject({
        ok: false,
        error: [{ code: 'type.claim-term-too-common', locale: 'fa' }],
      });
    }
  });

  it('treats a case or width only edit of a term as no removal', () => {
    const next = base({
      locales: {
        en: { ...base().locales.en!, claimTerms: ['HALAL', 'Halal Certified'] },
        ar: base().locales.ar!,
      },
    });
    expect(classifyTypeRevision(base(), next)).toEqual({
      relaxations: [],
      claimTermsChanged: false,
    });
  });

  it('reports added terms as a change that publishes at once', () => {
    const next = base({
      locales: {
        en: { ...base().locales.en!, claimTerms: ['halal', 'halal certified', 'zabiha'] },
        ar: base().locales.ar!,
      },
    });
    const c = classifyTypeRevision(base(), next);
    expect(c).toEqual({ relaxations: [], claimTermsChanged: true });
    expect(publicationOf(c)).toBe('publish-now');
  });

  it('reports terms of a newly added locale as changed', () => {
    const c = classifyTypeRevision(
      zz(),
      zz({ locales: { ...zz().locales, aa: zz().locales.zz! } }),
    );
    expect(c.claimTermsChanged).toBe(true);
    expect(c.relaxations).toEqual([]);
  });
});

describe('classifyTypeRevision, further cases (Sajad)', () => {
  it('does not flag the tightening direction of the other settings', () => {
    expect(
      classifyTypeRevision(zz(), zz({ autoApproveSelfDeclaration: false })).relaxations,
    ).toEqual([]);
    expect(classifyTypeRevision(base({ requiresExpiry: false }), base()).relaxations).toEqual([]);
    expect(
      classifyTypeRevision(base({ requiresIssuerRegistry: false }), base()).relaxations,
    ).toEqual([]);
  });

  it('flags a swapped term as a removal and a change, on AU and ZZ', () => {
    const swapped = base({
      locales: {
        en: { ...base().locales.en!, claimTerms: ['halal', 'zabiha'] },
        ar: base().locales.ar!,
      },
    });
    expect(classifyTypeRevision(base(), swapped)).toEqual({
      relaxations: ['claim-term-removed'],
      claimTermsChanged: true,
    });
    const zzSwap = zz({
      locales: { zz: { ...zz().locales.zz!, claimTerms: ['zedpure', 'зед ясно'] } },
    });
    expect(classifyTypeRevision(zz(), zzSwap).relaxations).toEqual(['claim-term-removed']);
  });

  it('treats a full-width and a Cyrillic case edit as no removal', () => {
    const fw = base({
      locales: {
        en: { ...base().locales.en!, claimTerms: ['ｈａｌａｌ', 'halal certified'] },
        ar: base().locales.ar!,
      },
    });
    expect(classifyTypeRevision(base(), fw).relaxations).toEqual([]);
    const cy = zz({
      locales: { zz: { ...zz().locales.zz!, claimTerms: ['zedpure', 'ЗЕД ЧИСТО'] } },
    });
    expect(classifyTypeRevision(zz(), cy)).toEqual({ relaxations: [], claimTermsChanged: false });
  });

  it('reports a dropped locale: a term or a matched name in it is a change, else it is not', () => {
    const noAr = base({ locales: { en: base().locales.en! } });
    expect(classifyTypeRevision(base(), noAr).claimTermsChanged).toBe(true);
    const emptyAr = (name: string) =>
      base({
        locales: { en: base().locales.en!, ar: { ...base().locales.ar!, name, claimTerms: [] } },
      });
    expect(classifyTypeRevision(emptyAr('حلال'), noAr).claimTermsChanged).toBe(true);
    const c = classifyTypeRevision(emptyAr('Halal'), noAr);
    expect(c.relaxations).toEqual(['locale-dropped']);
    expect(c.claimTermsChanged).toBe(false);
    const zzTwo = zz({ locales: { ...zz().locales, aa: zz().locales.zz! } });
    expect(classifyTypeRevision(zzTwo, zz()).relaxations).toEqual(['locale-dropped']);
  });
});

describe('validateTypeRevision, further cases (Sajad)', () => {
  const problems = (
    c: TypeRevisionContent,
    locales = LOCALES,
    prev: TypeRevisionContent | null = null,
  ) => {
    const r = validateTypeRevision(c, locales, prev, KEYS);
    return r.ok ? [] : r.error.map((p) => p.code);
  };
  const withEn = (over: Partial<TypeRevisionContent['locales'][string]>): TypeRevisionContent =>
    base({ locales: { en: { ...base().locales.en!, ...over }, ar: base().locales.ar! } });

  it('takes a seller guide with line breaks, and refuses markup, length and forbidden words', () => {
    const guide = (sellerGuide: string | null) => {
      const { zz: entry } = zz().locales;
      const result = validateTypeRevision(
        zz({ locales: { zz: { ...entry!, sellerGuide } } }),
        ['zz'],
        null,
        KEYS,
      );
      return result.ok ? [] : result.error;
    };
    expect(guide(null)).toEqual([]);
    expect(guide('Ask your body first.\nIt takes two weeks.')).toEqual([]);
    expect(guide('x'.repeat(1000))).toEqual([]);
    for (const bad of ['', 'x'.repeat(1001), '<b>Ask</b>', 'a\tb', 'a\u202eb']) {
      expect(guide(bad)).toEqual([{ code: 'type.guide-invalid', locale: 'zz' }]);
    }
    expect(guide('Approval is\nguaranteed')).toEqual([
      { code: 'type.text-forbidden-word', locale: 'zz' },
    ]);
  });

  it('enforces the text limits', () => {
    expect(problems(withEn({ name: 'x'.repeat(81) }))).toContain('type.text-invalid');
    expect(problems(withEn({ name: 'x'.repeat(80) }))).toEqual([]);
    expect(problems(withEn({ customerDescription: 'x'.repeat(501) }))).toContain(
      'type.text-invalid',
    );
    expect(problems(withEn({ customerDescription: ' ' }))).toContain('type.text-invalid');
    expect(problems(withEn({ claimTerms: ['x'.repeat(101)] }))).toContain('type.text-invalid');
    expect(
      problems(withEn({ claimTerms: Array.from({ length: 201 }, (_, i) => `term${i}`) })),
    ).toContain('type.text-invalid');
  });

  it('refuses an unknown verification mode', () => {
    expect(problems(base({ verificationMode: 'OTHER' as never }))).toContain(
      'type.verification-mode-invalid',
    );
  });

  it('keeps the mode when unchanged and refuses the change in both directions', () => {
    expect(problems(base(), LOCALES, base())).toEqual([]);
    expect(problems(zz(), ['zz'], zz())).toEqual([]);
    expect(problems(base({ locales: zz().locales }), ['zz'], zz())).toContain(
      'type.verification-mode-immutable',
    );
  });

  it('accepts NOT_APPLICABLE as a default and a valid ZZ revision', () => {
    expect(problems(base({ defaultBasis: 'NOT_APPLICABLE' }))).toEqual([]);
    expect(problems(zz(), ['zz'])).toEqual([]);
  });
});

describe('assertSecondAdmin', () => {
  it('refuses the author and accepts another admin', () => {
    expect(assertSecondAdmin('a1', 'a1')).toEqual({
      ok: false,
      error: { code: 'approval.same-admin' },
    });
    expect(assertSecondAdmin('a1', 'a2').ok).toBe(true);
    expect(assertSecondAdmin('', 'a2').ok).toBe(false);
    expect(assertSecondAdmin('a1', ' ').ok).toBe(false);
    expect(assertSecondAdmin('a1', 'A1 ').ok).toBe(false);
  });
});

describe('typeRevisionDiff (the read shape of a pending relaxation, design 7.6)', () => {
  it('lists each changed setting, text and term, and marks the relaxing ones', () => {
    const before = base();
    const after = base({
      requiresDocument: false,
      requiresExpiry: true,
      badgeIconKey: 'seal-2',
      locales: {
        en: {
          name: 'Halal food',
          customerDescription: 'Certified.',
          claimTerms: ['halal', 'zabiha'],
        },
      },
    });
    expect(typeRevisionDiff(before, after)).toEqual([
      { path: 'requiresDocument', before: true, after: false, relaxes: true },
      { path: 'badgeIconKey', before: 'seal', after: 'seal-2', relaxes: false },
      { path: 'locales.ar', before: true, after: false, relaxes: true },
      { path: 'names.en', before: 'Halal', after: 'Halal food', relaxes: false },
      { path: 'terms.en', before: 'halal certified', after: null, relaxes: true },
      { path: 'terms.en', before: null, after: 'zabiha', relaxes: false },
    ]);
  });

  it('names the kind of every requirement before any wording, for a list cut short (Hassan)', () => {
    const requirements = ['one', 'two'].map((key) => ({
      key,
      kind: 'file' as const,
      required: true,
      locales: { zz: { title: `Zed ${key}`, help: null } },
      choices: [],
    }));
    const { zz: entry } = zz().locales;
    const after = zz({ requirements, locales: { zz: { ...entry!, name: 'Zed Seal' } } });
    expect(typeRevisionDiff(zz(), after).map((line) => line.path)).toEqual([
      'requirements.one',
      'requirements.one.required',
      'requirements.two',
      'requirements.two.required',
      'names.zz',
      'requirements.one.title.zz',
      'requirements.two.title.zz',
    ]);
  });

  it('is empty for the same content and marks a tightening as not relaxing (ZZ)', () => {
    expect(typeRevisionDiff(zz(), zz())).toEqual([]);
    expect(typeRevisionDiff(zz(), zz({ autoApproveSelfDeclaration: false }))).toEqual([
      { path: 'autoApproveSelfDeclaration', before: true, after: false, relaxes: false },
    ]);
    expect(typeRevisionDiff(zz({ autoApproveSelfDeclaration: false }), zz())).toEqual([
      { path: 'autoApproveSelfDeclaration', before: false, after: true, relaxes: true },
    ]);
  });

  it('treats a case-only term edit as no change, as the classification does', () => {
    const after = base({
      locales: {
        ...base().locales,
        en: { ...base().locales.en!, claimTerms: ['HALAL', 'halal certified'] },
      },
    });
    expect(typeRevisionDiff(base(), after)).toEqual([]);
    expect(classifyTypeRevision(base(), after).relaxations).toEqual([]);
  });
});

describe('validateTypeRevision, the new-type rules (FE-091, design 5)', () => {
  const codes = (content: TypeRevisionContent, locales = LOCALES): string[] => {
    const result = validateTypeRevision(content, locales, null, KEYS);
    return result.ok ? [] : result.error.map((problem) => problem.code);
  };

  it('requires a document for a certificate from an issuer', () => {
    expect(codes(base({ requiresDocument: false }))).toEqual(['type.document-required']);
    expect(codes(base())).toEqual([]);
  });

  it('refuses an issuer registry on a seller declaration', () => {
    expect(codes(zz({ requiresIssuerRegistry: true }), ['zz'])).toEqual([
      'type.issuer-registry-not-allowed',
    ]);
    expect(codes(zz(), ['zz'])).toEqual([]);
  });

  it('takes only badge artwork that exists, text included', () => {
    expect(KEYS).toEqual(['text', 'halal', 'kosher', 'vegan', 'organic', 'seal', 'leaf']);
    for (const key of KEYS) expect(codes(base({ badgeIconKey: key }))).toEqual([]);
    for (const key of ['shield', 'star', 'halal2']) {
      expect(codes(base({ badgeIconKey: key }))).toEqual(['type.badge-icon-invalid']);
    }
  });

  it('refuses forbidden words in a name or description, also disguised, as whole words', () => {
    const withText = (name: string, customerDescription: string) =>
      base({
        locales: {
          en: { name, customerDescription, claimTerms: ['halal'] },
          ar: { name: 'حلال', customerDescription: 'معتمد', claimTerms: ['حلال'] },
        },
      });
    for (const [name, description] of [
      ['Halal', 'Guaranteed halal.'],
      ['Halal', 'Follows the fatwa of the council.'],
      ['Halal', 'Free of every ALLERGEN.'],
      ['Halal', 'A healthy choice.'],
      ['Gu4rantee', 'The seller holds a certificate.'],
      ['Halal', 'Certified by MondaPac.'],
      // Split, dotted and stretched spellings read as the plain word (Hassan).
      ['Halal', 'Guaran-tee of the council.'],
      ['Halal', 'A g.u.a.r.a.n.t.e.e for you.'],
      ['Halal', 'Guaaaranteed halal.'],
      ['Halal', 'Guaranteeing halal.'],
      ['Halal', 'Good for your health.'],
      ['Halal', 'A healthier choice.'],
      ['Halal', 'Approved by MondaPac.'],
      ['Halal', 'MondaPac verified.'],
      ['Halal', 'MondaPac approved.'],
      ['Halal', 'Mondapac-certified.'],
    ] as const) {
      expect([description, codes(withText(name, description))]).toEqual([
        description,
        ['type.text-forbidden-word'],
      ]);
    }
    // Whole words only: "secure" holds "cure", "rule" is not "ruling".
    expect(codes(withText('Halal', 'Kept secure under the rule of the certifier.'))).toEqual([]);
    // A compacted run starts and ends on whole words: "procured" and "overruling" hold nothing.
    expect(codes(withText('Halal', 'Procured from an overruling supplier.'))).toEqual([]);
  });

  it('refuses a claim term made only of common words, but not a phrase with another word', () => {
    const withTerms = (terms: string[]) =>
      base({
        locales: {
          en: { name: 'Organic', customerDescription: 'Checked.', claimTerms: terms },
          ar: { name: 'حلال', customerDescription: 'معتمد', claimTerms: [] },
        },
      });
    expect(codes(withTerms(['organic', 'Natural']))).toEqual(['type.claim-term-too-common']);
    expect(codes(withTerms(['organic', 'CERTIFIED']))).toEqual(['type.claim-term-too-common']);
    expect(codes(withTerms(['organic', 'certified organic']))).toEqual([]);
    // A term made only of common words is refused too (Hassan).
    expect(codes(withTerms(['organic', 'fresh food']))).toEqual(['type.claim-term-too-common']);
    expect(codes(withTerms(['organic', 'Natural Products']))).toEqual([
      'type.claim-term-too-common',
    ]);
  });

  it('passes the checked-in seeds of both Markets (run against the seed first)', () => {
    const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
    const seeds: Record<string, readonly SeededType[]> = {
      ...loadFileTypeSeeds(),
      ZZ: ZZ_CERTIFICATION_TYPES,
    };
    expect(Object.keys(seeds).sort()).toEqual(['AU', 'ZZ']);
    for (const [marketId, types] of Object.entries(seeds)) {
      const { supportedLocales } = markets.get(marketId as MarketId);
      for (const seeded of types) {
        expect([seeded.code, codes(seeded.content, supportedLocales)]).toEqual([seeded.code, []]);
      }
    }
  });
});
