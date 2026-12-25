import { canonicalJson, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  answersThatFit,
  answerValuesOf,
  fileRequirementOf,
  incompleteRequirements,
  MAX_ANSWER_TEXT_LENGTH,
  parseAnswers,
  requirementChanges,
  sameAnswers,
  submissionContentForm,
  type RequirementAnswer,
} from './requirement-answer';
import { SUBMISSION_CONTENT_SCHEMA_VERSION } from './seller-certificate';
import type { RequirementKind, TypeRequirement } from './type-requirement';

const requirement = (
  key: string,
  kind: RequirementKind,
  overrides: Partial<TypeRequirement> = {},
): TypeRequirement => ({
  key,
  kind,
  required: true,
  locales: { en: { title: `Title of ${key}`, help: null } },
  choices:
    kind === 'choice'
      ? [
          { key: 'north', labels: { en: 'North' } },
          { key: 'south', labels: { en: 'South' } },
        ]
      : [],
  ...overrides,
});

const ASKED = [
  requirement('hygiene', 'confirmation'),
  requirement('site', 'short-text'),
  requirement('audited', 'date', { required: false }),
  requirement('region', 'choice'),
  requirement('licence', 'file'),
];
const day = Temporal.PlainDate.from('2026-05-31');
const ANSWERS: readonly RequirementAnswer[] = [
  { key: 'hygiene', kind: 'confirmation' },
  { key: 'site', kind: 'short-text', text: 'North kitchen' },
  { key: 'audited', kind: 'date', date: day },
  { key: 'region', kind: 'choice', choice: 'south' },
];
const VALUES = { hygiene: true, site: 'North kitchen', audited: '2026-05-31', region: 'south' };

describe('parseAnswers', () => {
  it('reads one value per kind, in the order asked, and gives the same values back', () => {
    const { region, ...rest } = VALUES;
    const parsed = parseAnswers({ region, ...rest, site: '  North kitchen ' }, ASKED);
    expect(parsed).toEqual({ ok: true, value: ANSWERS });
    if (parsed.ok) expect(answerValuesOf(parsed.value)).toEqual(VALUES);
  });

  it('takes null, an empty text, an unticked box and an absent key as no answer', () => {
    expect(parseAnswers({ hygiene: false, site: '  ', audited: null }, ASKED)).toEqual({
      ok: true,
      value: [],
    });
  });

  it.each([
    ['a ticked text', { hygiene: 'yes' }, 'answers.hygiene', 'type'],
    ['a number', { site: 4 }, 'answers.site', 'type'],
    ['a long text', { site: 'x'.repeat(MAX_ANSWER_TEXT_LENGTH + 1) }, 'answers.site', 'too-long'],
    ['a control character', { site: 'a\u0007b' }, 'answers.site', 'invalid-character'],
    ['a date that does not exist', { audited: '2026-02-30' }, 'answers.audited', 'format'],
    ['a choice not offered', { region: 'west' }, 'answers.region', 'unknown'],
    ['a choice that is no text', { region: ['north'] }, 'answers.region', 'type'],
    ['a value for a file', { licence: 'x.pdf' }, 'answers.licence', 'not-applicable'],
    ['a key not asked', { other: 'x' }, 'answers.other', 'unknown-field'],
    ['an inherited name', { constructor: 'x' }, 'answers.constructor', 'unknown-field'],
    ['a key of another shape, not echoed', { 'My Key!': 'x' }, 'answers', 'unknown-field'],
  ])('refuses %s', (_name, input, path, code) => {
    expect(parseAnswers(input, ASKED)).toEqual({ ok: false, error: [{ path, code }] });
  });

  it.each([null, undefined, 'x', [], 3])('refuses %p instead of an object', (input) => {
    expect(parseAnswers(input, ASKED)).toEqual({
      ok: false,
      error: [{ path: 'answers', code: 'type' }],
    });
  });
});

describe('sameAnswers', () => {
  it('compares by key and value, not by order', () => {
    expect(sameAnswers(ANSWERS, [...ANSWERS].reverse())).toBe(true);
    expect(sameAnswers(ANSWERS, ANSWERS.slice(1))).toBe(false);
    expect(
      sameAnswers(ANSWERS, [
        ...ANSWERS.slice(0, 3),
        { key: 'region', kind: 'choice', choice: 'north' },
      ]),
    ).toBe(false);
    expect(
      sameAnswers(
        [{ key: 'a', kind: 'short-text', text: 'x' }],
        [{ key: 'a', kind: 'choice', choice: 'x' }],
      ),
    ).toBe(false);
  });
});

describe('a new revision of the type', () => {
  const NEXT = [
    requirement('region', 'choice', { choices: [{ key: 'north', labels: { en: 'North' } }] }),
    requirement('site', 'date'),
    requirement('hygiene', 'confirmation'),
    requirement('storage', 'short-text'),
  ];

  it('keeps the answers that still answer it', () => {
    expect(answersThatFit(ANSWERS, NEXT)).toEqual([{ key: 'hygiene', kind: 'confirmation' }]);
    expect(answersThatFit(ANSWERS, ASKED)).toEqual(ANSWERS);
  });

  it('tells what was added, changed and removed; a new order alone is nothing', () => {
    expect(requirementChanges(ASKED, NEXT)).toEqual([
      { key: 'region', change: 'changed' },
      { key: 'site', change: 'changed' },
      { key: 'storage', change: 'added' },
      { key: 'audited', change: 'removed' },
      { key: 'licence', change: 'removed' },
    ]);
    expect(requirementChanges(ASKED, [...ASKED].reverse())).toEqual([]);
    expect(
      requirementChanges(ASKED, [
        { ...ASKED[0]!, locales: { en: { title: 'Another title', help: null } } },
        ...ASKED.slice(1),
      ]),
    ).toEqual([{ key: 'hygiene', change: 'changed' }]);
  });
});

describe('incompleteRequirements', () => {
  it('asks for each required requirement and never for an optional one', () => {
    expect(incompleteRequirements(ASKED, [], [null])).toEqual([
      { path: 'answers.hygiene', code: 'required' },
      { path: 'answers.site', code: 'required' },
      { path: 'answers.region', code: 'required' },
      { path: 'answers.licence', code: 'required' },
    ]);
    expect(incompleteRequirements(ASKED, ANSWERS, ['licence', null, 'licence'])).toEqual([]);
  });

  it('takes no answer of another kind and no file for a requirement that is not a file one', () => {
    expect(
      incompleteRequirements(
        [ASKED[1]!],
        [{ key: 'site', kind: 'choice', choice: 'x' }],
        ['site', 'site'],
      ),
    ).toEqual([
      { path: 'answers.site', code: 'required' },
      { path: 'answers.site', code: 'not-asked' },
    ]);
  });

  it('names a file kept for a requirement that is no longer asked', () => {
    expect(incompleteRequirements([], [], ['licence', null])).toEqual([
      { path: 'answers.licence', code: 'not-asked' },
    ]);
    expect(fileRequirementOf(ASKED, 'licence')).toBe(ASKED[4]);
    expect(fileRequirementOf(ASKED, 'site')).toBeNull();
  });
});

describe('submissionContentForm', () => {
  const hashed = {
    typeRevisionId: 'r1',
    content: {
      issuerId: 'i1' as Id<'Issuer'>,
      certificateNumber: 'HC-1',
      issueDate: null,
      expiryDate: Temporal.PlainDate.from('2027-12-31'),
      selfDeclared: null,
      selfDeclarationNote: null,
    },
    answers: ANSWERS,
    documents: [
      { sha256: 'aa', requirementKey: null },
      { sha256: 'bb', requirementKey: 'licence' },
    ],
  };
  const text = (version: 1 | 2) => {
    const canonical = canonicalJson(submissionContentForm(version, hashed));
    if (!canonical.ok) throw new Error('not canonical');
    return canonical.value;
  };

  // The two texts are what stored hashes were computed over: a change here breaks every stored one.
  it('keeps version 1 as submissions before the answers were hashed', () => {
    expect(text(1)).toBe(
      '{"certificateNumber":"HC-1","documents":["aa","bb"],"expiryDate":"2027-12-31",' +
        '"issueDate":null,"issuerId":"i1","schemaVersion":1,"selfDeclarationNote":null,' +
        '"selfDeclared":null,"typeRevisionId":"r1"}',
    );
  });

  it('covers in version 2 every answer and the requirement of each file', () => {
    expect(SUBMISSION_CONTENT_SCHEMA_VERSION).toBe(2);
    expect(text(2)).toBe(
      '{"answers":[{"key":"audited","kind":"date","value":"2026-05-31"},' +
        '{"key":"hygiene","kind":"confirmation","value":true},' +
        '{"key":"region","kind":"choice","value":"south"},' +
        '{"key":"site","kind":"short-text","value":"North kitchen"}],' +
        '"certificateNumber":"HC-1","documents":[{"requirementKey":null,"sha256":"aa"},' +
        '{"requirementKey":"licence","sha256":"bb"}],"expiryDate":"2027-12-31",' +
        '"issueDate":null,"issuerId":"i1","schemaVersion":2,"selfDeclarationNote":null,' +
        '"selfDeclared":null,"typeRevisionId":"r1"}',
    );
  });
});
