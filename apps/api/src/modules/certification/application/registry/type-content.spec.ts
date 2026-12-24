import type { TypeRequirement } from '../../domain/type-requirement';
import type { TypeRevisionContent } from '../../domain/type-revision';
import { typeRevisionContentIn } from './type-content';

// The shape of a revision's guide and requirements in a request body (build brief 1.1a): what is
// taken, cleaned, kept from the published revision when omitted, and refused.

const REQUIREMENT: TypeRequirement = {
  key: 'site',
  kind: 'short-text',
  required: true,
  locales: { zz: { title: 'Zed site', help: null } },
  choices: [],
};
const PUBLISHED: TypeRevisionContent = {
  verificationMode: 'THIRD_PARTY_DOCUMENT',
  requiresIssuerRegistry: true,
  requiresDocument: true,
  requiresExpiry: true,
  defaultBasis: 'SELLER_REQUIRED',
  autoApproveSelfDeclaration: false,
  badgeIconKey: 'seal',
  locales: {
    zz: { name: 'Zed', customerDescription: 'Zed.', claimTerms: ['zed'], sellerGuide: 'Old guide' },
  },
  requirements: [REQUIREMENT],
};
const zzText = { name: 'Zed', customerDescription: 'Zed.', claimTerms: ['zed'] };
const parse = (
  over: Record<string, unknown> = {},
  published: TypeRevisionContent | null = PUBLISHED,
) => {
  const { requirements: _r, ...rest } = PUBLISHED;
  return typeRevisionContentIn(
    { ...rest, locales: { zz: zzText }, ...over },
    'THIRD_PARTY_DOCUMENT',
    published,
  );
};
const value = (...args: Parameters<typeof parse>) => {
  const parsed = parse(...args);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems));
  return parsed.value;
};

describe('typeRevisionContentIn: guide and requirements', () => {
  it('keeps the published ones when omitted, and has none for a new type', () => {
    expect(value()).toEqual(PUBLISHED);
    const fresh = value({}, null);
    expect(fresh.requirements).toEqual([]);
    expect(fresh.locales['zz']!.sellerGuide).toBeNull();
    // A revision saved before they existed.
    const { requirements: _r, ...rest } = PUBLISHED;
    expect(value({}, { ...rest, locales: { zz: zzText } }).requirements).toEqual([]);
  });

  it('clears them on null, blank text and an empty list', () => {
    for (const sellerGuide of [null, '', ' \r\n ']) {
      const cleared = value({ requirements: [], locales: { zz: { ...zzText, sellerGuide } } });
      expect(cleared.requirements).toEqual([]);
      expect(cleared.locales['zz']!.sellerGuide).toBeNull();
    }
  });

  it('trims the texts and folds line ends', () => {
    const taken = value({
      locales: { zz: { ...zzText, sellerGuide: ' First\r\nSecond ' } },
      requirements: [
        {
          key: 'scope',
          kind: 'choice',
          required: false,
          locales: { zz: { title: ' Scope ', help: ' One\r\nTwo ' } },
          choices: [{ key: 'all', labels: { zz: ' All ' } }],
        },
      ],
    });
    expect(taken.locales['zz']!.sellerGuide).toBe('First\nSecond');
    expect(taken.requirements).toEqual([
      {
        key: 'scope',
        kind: 'choice',
        required: false,
        locales: { zz: { title: 'Scope', help: 'One\nTwo' } },
        choices: [{ key: 'all', labels: { zz: 'All' } }],
      },
    ]);
  });

  it.each([
    ['not a list', 'x', 'content.requirements', 'type'],
    ['null', null, 'content.requirements', 'type'],
    ['too many', Array(13).fill(REQUIREMENT), 'content.requirements', 'too-many'],
    ['not an object', [REQUIREMENT, 5], 'content.requirements.1', 'type'],
    ['a hole', Array(1), 'content.requirements.0', 'type'],
    ['an unknown field', [{ ...REQUIREMENT, x: 1 }], 'content.requirements.0.x', 'unknown-field'],
    [
      'no required',
      [{ ...REQUIREMENT, required: 'yes' }],
      'content.requirements.0.required',
      'type',
    ],
    ['no key', [{ ...REQUIREMENT, key: 1 }], 'content.requirements.0.key', 'type'],
    ['no kind', [{ ...REQUIREMENT, kind: null }], 'content.requirements.0.kind', 'type'],
    [
      'an unknown text field',
      [{ ...REQUIREMENT, locales: { zz: { title: 'Z', html: 'x' } } }],
      'content.requirements.0.locales',
      'type',
    ],
    [
      'a label that is no text',
      [{ ...REQUIREMENT, choices: [{ key: 'all', labels: { zz: 1 } }] }],
      'content.requirements.0.choices',
      'type',
    ],
  ])('refuses requirements that are %s', (_label, requirements, path, code) => {
    expect(parse({ requirements })).toEqual({ ok: false, problems: [{ path, code }] });
  });

  it('refuses a guide that is no text', () => {
    expect(parse({ locales: { zz: { ...zzText, sellerGuide: 5 } } }).ok).toBe(false);
  });

  it('does not take a key of the body as a prototype', () => {
    const body = JSON.parse(
      '[{"key":"site","kind":"date","required":true,"locales":{"__proto__":{"title":"X"}}}]',
    ) as unknown;
    const taken = value({ requirements: body });
    expect(Object.keys(taken.requirements![0]!.locales)).toEqual(['__proto__']);
  });
});
