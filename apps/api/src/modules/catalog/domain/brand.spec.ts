import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  aliasForMergedName,
  azLetterOf,
  Brand,
  BRAND_ARCHIVE_REASON_MAX,
  brandArchiveReasonOf,
  brandNameKey,
  brandValueOf,
  groupBrandsAZ,
  isBrandSlug,
  parseBrandContent,
  parseBrandFocus,
  parseBrandSeo,
  parseBrandTexts,
  sameBrandSpelling,
  suggestBrandSlug,
  tidyBrandName,
  type BrandContent,
} from './brand';

// The brand domain is Market-agnostic by design: a brand is shared by every Market and carries no
// Market, currency, tax or locale, so there is no per-Market behaviour to fix. The two Market
// fixtures are exercised where a Market matters (the HTTP and database specs of the brand package).

const T0 = Temporal.Instant.from('2026-10-28T00:00:00Z');
const T1 = Temporal.Instant.from('2026-10-28T01:00:00Z');
const brandId = (n: number) => `brand-${n}` as Id<'Brand'>;
const admin = 'admin-1' as Id<'Account'>;
const seller = 'seller-1' as Id<'Seller'>;

const content = (overrides: Partial<BrandContent> = {}): BrandContent => ({
  name: 'Fuji & Co.',
  summary: null,
  originCountry: null,
  logoImageId: null,
  logoAlt: null,
  headerImageId: null,
  ...overrides,
});

function active(n = 1, name = 'Fuji & Co.'): Brand {
  const created = Brand.create({
    id: brandId(n),
    content: content({ name }),
    slug: suggestBrandSlug(name),
    origin: { kind: 'admin', accountId: admin },
    summaryLocale: 'en',
    now: T0,
  });
  if (!created.ok) throw new Error(created.error.code);
  return Brand.restore(created.value.state);
}

function draft(n = 1, name = 'Fuji & Co.'): Brand {
  const created = Brand.create({
    id: brandId(n),
    content: content({ name }),
    slug: suggestBrandSlug(name),
    origin: { kind: 'seller', sellerId: seller },
    summaryLocale: 'en',
    now: T0,
  });
  if (!created.ok) throw new Error(created.error.code);
  return Brand.restore(created.value.state);
}

describe('brand names and keys', () => {
  it('tidies a name: trims the ends and folds inner whitespace', () => {
    expect(tidyBrandName('  Fuji \t  Foods \n')).toBe('Fuji Foods');
  });

  it.each([
    ['Fuji & Co.', 'Fuji and Co', 'FUJI AND CO', 'fuji-and-co', ' Fuji&Co '],
    ['A.B.C', 'abc', 'ABC', 'A B C', 'a-b-c'],
  ])('gives near-duplicates one key: %s', (...names) => {
    const keys = new Set(names.map(brandNameKey));
    expect(keys.size).toBe(1);
  });

  it('keeps different brands apart and keeps non-Latin letters', () => {
    expect(brandNameKey('Acme')).not.toBe(brandNameKey('Acne'));
    expect(brandNameKey('Johnson & Johnson')).toBe('johnsonandjohnson');
    expect(brandNameKey('مندا')).toBe('مندا');
    expect(brandNameKey('!!! -')).toBe('');
  });

  it('suggests an ASCII slug within the limit, without accents or edge hyphens', () => {
    expect(suggestBrandSlug('Fuji & Co.')).toBe('fuji-co');
    expect(suggestBrandSlug('Café Crème')).toBe('cafe-creme');
    expect(suggestBrandSlug('---')).toBe('brand');
    expect(suggestBrandSlug('مندا')).toBe('brand');
    const long = suggestBrandSlug(`${'abcde '.repeat(30)}`);
    expect(long.length).toBeLessThanOrEqual(70);
    expect(isBrandSlug(long)).toBe(true);
    expect(long.endsWith('-')).toBe(false);
  });

  it.each([
    ['acme', true],
    ['acme-2', true],
    ['a1-b2-c3', true],
    ['Acme', false],
    ['acme-', false],
    ['-acme', false],
    ['ac--me', false],
    ['ac me', false],
    ['', false],
    ['a'.repeat(81), false],
  ])('judges the slug %j valid: %s', (slug, valid) => {
    expect(isBrandSlug(slug)).toBe(valid);
  });

  it('compares spellings apart from case and edge spaces', () => {
    expect(sameBrandSpelling(' Acme ', 'ACME')).toBe(true);
    expect(sameBrandSpelling('Acme', 'Acme Foods')).toBe(false);
  });

  it('reads the brand attribute text of a revision, only when it is plain text', () => {
    expect(brandValueOf({ brand: '  Acme  Foods ' })).toBe('Acme Foods');
    expect(brandValueOf({ brand: '   ' })).toBeNull();
    expect(brandValueOf({ brand: { 'en-AU': 'Acme' } })).toBeNull();
    expect(brandValueOf({ colour: 'red' })).toBeNull();
  });
});

describe('parseBrandContent', () => {
  it('refuses a summary and a logo alt text that the content filter blocks', () => {
    const blocked = (text: string): boolean => text.includes('badword');
    const result = parseBrandContent(
      {
        name: 'Acme',
        summary: 'a badword here',
        logoImageId: '11111111-1111-4111-8111-111111111111',
        logoAlt: 'badword logo',
      },
      blocked,
    );
    expect(result).toEqual({
      ok: false,
      error: [
        { path: 'summary', code: 'blocked-term' },
        { path: 'logoAlt', code: 'blocked-term' },
      ],
    });
    expect(parseBrandContent({ name: 'Acme', summary: 'fine' }, blocked).ok).toBe(true);
  });

  it('accepts a minimal brand and a full one', () => {
    expect(parseBrandContent({ name: ' Acme ' })).toEqual({
      ok: true,
      value: {
        name: 'Acme',
        summary: null,
        originCountry: null,
        logoImageId: null,
        logoAlt: null,
        headerImageId: null,
      },
    });
    const logo = '01990000-0000-7000-8000-00000000a001';
    const header = '01990000-0000-7000-8000-00000000a002';
    expect(
      parseBrandContent({
        name: 'Acme',
        summary: 'Makers of anvils.',
        originCountry: 'JP',
        logoImageId: logo,
        logoAlt: 'The Acme anvil',
        headerImageId: header,
      }),
    ).toMatchObject({ ok: true, value: { originCountry: 'JP', logoImageId: logo } });
  });

  it('reports every problem at once, with stable codes', () => {
    const result = parseBrandContent({
      name: '   ',
      summary: 'x'.repeat(1001),
      originCountry: 'jp',
      logoImageId: 'nope',
      headerImageId: 5,
    });
    expect(result).toEqual({
      ok: false,
      error: [
        { path: 'name', code: 'required' },
        { path: 'summary', code: 'too-long' },
        { path: 'originCountry', code: 'format' },
        { path: 'logoImageId', code: 'format' },
        { path: 'headerImageId', code: 'format' },
      ],
    });
  });

  it.each([
    [{ name: 'x'.repeat(121) }, 'too-long'],
    [{ name: 'Ac​me' }, 'chars'],
    [{ name: '!!!' }, 'no-letters'],
    [{ name: 5 }, 'required'],
  ])('refuses the name %j', (input, code) => {
    expect(parseBrandContent(input)).toEqual({ ok: false, error: [{ path: 'name', code }] });
  });

  it('ties a logo to its alt text, both ways', () => {
    const logo = '01990000-0000-7000-8000-00000000a001';
    expect(parseBrandContent({ name: 'Acme', logoImageId: logo })).toEqual({
      ok: false,
      error: [{ path: 'logoAlt', code: 'required' }],
    });
    expect(parseBrandContent({ name: 'Acme', logoAlt: 'A logo' })).toEqual({
      ok: false,
      error: [{ path: 'logoAlt', code: 'no-logo' }],
    });
  });
});

describe('Brand creation and status transitions', () => {
  it('creates an admin brand active and records the admin as approver', () => {
    const brand = active();
    expect(brand.state).toMatchObject({
      status: 'active',
      approvedBy: admin,
      proposedBySellerId: null,
      nameKey: 'fujiandco',
      version: 1,
      mergedIntoId: null,
    });
    expect(brand.hasChanges).toBe(false);
  });

  it("creates a seller's proposal as an unapproved draft", () => {
    expect(draft().state).toMatchObject({
      status: 'draft',
      approvedBy: null,
      proposedBySellerId: seller,
    });
  });

  it('refuses a slug that is not a slug', () => {
    expect(
      Brand.create({
        id: brandId(1),
        content: content(),
        slug: 'Not A Slug',
        origin: { kind: 'admin', accountId: admin },
        summaryLocale: 'en',
        now: T0,
      }),
    ).toEqual({ ok: false, error: { code: 'brand.slug-invalid' } });
  });

  it('approves a draft once: draft to active, by an admin', () => {
    const approved = draft().approve({ accountId: admin, now: T1 });
    if (!approved.ok) throw new Error(approved.error.code);
    expect(approved.value.state).toMatchObject({
      status: 'active',
      approvedBy: admin,
      version: 2,
      updatedAt: T1,
    });
    expect(approved.value.hasChanges).toBe(true);
    expect(approved.value.persistedVersion).toBe(1);
    expect(approved.value.approve({ accountId: admin, now: T1 })).toEqual({
      ok: false,
      error: { code: 'brand.not-draft' },
    });
    expect(active().approve({ accountId: admin, now: T1 })).toEqual({
      ok: false,
      error: { code: 'brand.not-draft' },
    });
  });

  it('archives a draft or an active brand, and an archived brand is final', () => {
    for (const brand of [draft(), active()]) {
      const archived = brand.archive({ now: T1 });
      if (!archived.ok) throw new Error(archived.error.code);
      expect(archived.value.state.status).toBe('archived');
      expect(archived.value.archive({ now: T1 })).toEqual({
        ok: false,
        error: { code: 'brand.already-archived' },
      });
      expect(archived.value.approve({ accountId: admin, now: T1 })).toEqual({
        ok: false,
        error: { code: 'brand.not-draft' },
      });
      expect(archived.value.edit({ content: content(), now: T1 })).toEqual({
        ok: false,
        error: { code: 'brand.archived' },
      });
    }
  });

  it('keeps an optional archive reason, trimmed; no reason or an empty one is none', () => {
    const turnedDown = draft().archive({ now: T1, reason: '  Duplicate of an existing brand. ' });
    if (!turnedDown.ok) throw new Error(turnedDown.error.code);
    expect(turnedDown.value.state.archiveReason).toBe('Duplicate of an existing brand.');

    for (const reason of [undefined, null, '', '   ']) {
      const archived = active().archive({ now: T1, reason });
      expect(archived.ok && archived.value.state.archiveReason).toBeNull();
    }
    expect(active().state.archiveReason).toBeNull();
  });

  it('brings an archived brand back to what its approval says, without its reason', () => {
    const archived = (brand: Brand) => {
      const done = brand.archive({ now: T1, reason: 'Closed' });
      if (!done.ok) throw new Error(done.error.code);
      return done.value;
    };
    const back = archived(active()).bringBack({ now: T1 });
    if (!back.ok) throw new Error(back.error.code);
    expect(back.value.state).toMatchObject({ status: 'active', archiveReason: null, version: 3 });
    // A turned-down proposal waits again; one that was approved before its archive is live again.
    const proposal = archived(draft()).bringBack({ now: T1 });
    expect(proposal.ok && proposal.value.state.status).toBe('draft');
    const approved = draft().approve({ accountId: admin, now: T1 });
    if (!approved.ok) throw new Error(approved.error.code);
    const again = archived(approved.value).bringBack({ now: T1 });
    expect(again.ok && again.value.state.status).toBe('active');
    // A backfilled brand has neither an approver nor a proposer: it was live.
    const old = Brand.restore({ ...active().state, status: 'archived', approvedBy: null });
    const live = old.bringBack({ now: T1 });
    expect(live.ok && live.value.state.status).toBe('active');
  });

  it('refuses to bring back a brand that is not archived, or one that was merged', () => {
    expect(active().bringBack({ now: T1 })).toEqual({
      ok: false,
      error: { code: 'brand.not-archived' },
    });
    const merged = active(1).mergeInto({ target: active(2).state, now: T1 });
    if (!merged.ok) throw new Error(merged.error.code);
    expect(merged.value.bringBack({ now: T1 })).toEqual({
      ok: false,
      error: { code: 'brand.restore-merged' },
    });
  });

  it('refuses an archive reason over 500 characters or with a control character', () => {
    const exact = active().archive({ now: T1, reason: 'x'.repeat(BRAND_ARCHIVE_REASON_MAX) });
    expect(exact.ok).toBe(true);
    for (const reason of ['x'.repeat(BRAND_ARCHIVE_REASON_MAX + 1), 'a\u0000b', 'a\nb', 'a b']) {
      expect(active().archive({ now: T1, reason })).toEqual({
        ok: false,
        error: { code: 'brand.archive-reason-invalid' },
      });
    }
  });

  it('counts the reason length in characters and accepts a zero-width non-joiner', () => {
    expect(brandArchiveReasonOf('\u{1F600}'.repeat(BRAND_ARCHIVE_REASON_MAX)).ok).toBe(true);
    expect(brandArchiveReasonOf('می‌خواهم')).toEqual({ ok: true, value: 'می‌خواهم' });
    expect(brandArchiveReasonOf('Note \uFFF9 here').ok).toBe(true);
    for (const forbidden of ['\u0085', '\u007f', '\u2029', '\u001f'])
      expect(brandArchiveReasonOf(`a${forbidden}b`)).toEqual({ ok: false, error: 'chars' });
    expect(brandArchiveReasonOf(12)).toEqual({ ok: false, error: 'type' });
    expect(brandArchiveReasonOf('x'.repeat(501))).toEqual({ ok: false, error: 'too-long' });
    expect(brandArchiveReasonOf('a\tb')).toEqual({ ok: false, error: 'chars' });
  });

  it('does not change the original when a command returns the next state', () => {
    const brand = active();
    brand.archive({ now: T1 });
    expect(brand.state.status).toBe('active');
    expect(brand.state.version).toBe(1);
  });
});

describe('Brand edit', () => {
  it('replaces the content, recomputes the name key and raises the version', () => {
    const edited = active().edit({
      content: content({ name: 'Fuji Foods', summary: 'Rice.', originCountry: 'JP' }),
      now: T1,
    });
    if (!edited.ok) throw new Error(edited.error.code);
    expect(edited.value.state).toMatchObject({
      name: 'Fuji Foods',
      nameKey: 'fujifoods',
      summary: 'Rice.',
      originCountry: 'JP',
      slug: 'fuji-co',
      version: 2,
    });
  });

  it('changes the slug of a draft only: a public URL stays', () => {
    const asDraft = draft().edit({ content: content(), slug: 'fuji-foods', now: T1 });
    expect(asDraft.ok && asDraft.value.state.slug).toBe('fuji-foods');
    expect(active().edit({ content: content(), slug: 'fuji-foods', now: T1 })).toEqual({
      ok: false,
      error: { code: 'brand.slug-locked' },
    });
    // The same slug again is not a change.
    expect(active().edit({ content: content(), slug: 'fuji-co', now: T1 }).ok).toBe(true);
    expect(draft().edit({ content: content(), slug: 'Bad Slug', now: T1 })).toEqual({
      ok: false,
      error: { code: 'brand.slug-invalid' },
    });
  });
});

describe('Brand merge rules', () => {
  const target = (n = 2) => active(n, 'Fuji Foods');

  it('archives the source into an active target and records where it went', () => {
    const merged = active(1).mergeInto({ target: target().state, now: T1 });
    if (!merged.ok) throw new Error(merged.error.code);
    expect(merged.value.state).toMatchObject({
      status: 'archived',
      mergedIntoId: brandId(2),
      archiveReason: null,
      version: 2,
    });
  });

  it('merges a draft proposal into an active brand too', () => {
    const merged = draft(1).mergeInto({ target: target().state, now: T1 });
    expect(merged.ok && merged.value.state.status).toBe('archived');
  });

  it('refuses a brand merged into itself', () => {
    const brand = active(1);
    expect(brand.mergeInto({ target: brand.state, now: T1 })).toEqual({
      ok: false,
      error: { code: 'brand.merge-into-itself' },
    });
  });

  it('refuses a target that is a draft or archived', () => {
    const archivedTarget = target().archive({ now: T1 });
    if (!archivedTarget.ok) throw new Error('archive');
    for (const refused of [draft(2).state, archivedTarget.value.state]) {
      expect(active(1).mergeInto({ target: refused, now: T1 })).toEqual({
        ok: false,
        error: { code: 'brand.merge-target-not-active' },
      });
    }
  });

  it('refuses an archived source, unless it was already merged into this same target', () => {
    const archived = active(1).archive({ now: T1 });
    if (!archived.ok) throw new Error('archive');
    expect(archived.value.mergeInto({ target: target().state, now: T1 })).toEqual({
      ok: false,
      error: { code: 'brand.merge-source-archived' },
    });

    const merged = active(1).mergeInto({ target: target(2).state, now: T1 });
    if (!merged.ok) throw new Error('merge');
    const stored = Brand.restore(merged.value.state);
    // A repeat for another Market's products: allowed, and it changes nothing about the source.
    const again = stored.mergeInto({ target: target(2).state, now: T1 });
    expect(again.ok && again.value.hasChanges).toBe(false);
    // Another target is a different merge.
    expect(stored.mergeInto({ target: target(3).state, now: T1 })).toEqual({
      ok: false,
      error: { code: 'brand.merge-source-archived' },
    });
  });

  it('takes an archived source whose name or spelling the target took, and Undo leaves it archived', () => {
    const archived = active(1).archive({ now: T1, reason: 'Closed' });
    if (!archived.ok) throw new Error('archive');
    const merged = archived.value.mergeInto({
      target: target().state,
      takenByTarget: true,
      now: T1,
    });
    if (!merged.ok) throw new Error(merged.error.code);
    expect(merged.value.state).toMatchObject({
      status: 'archived',
      mergedIntoId: brandId(2),
      archiveReason: 'Closed',
    });
    const undone = merged.value.undoMerge({
      targetId: brandId(2),
      priorStatus: 'archived',
      now: T1,
    });
    expect(undone.ok && undone.value.state).toMatchObject({
      status: 'archived',
      mergedIntoId: null,
      archiveReason: 'Closed',
    });
    // Merged already: what a third brand took changes nothing.
    expect(
      merged.value.mergeInto({ target: target(3).state, takenByTarget: true, now: T1 }),
    ).toEqual({ ok: false, error: { code: 'brand.merge-source-archived' } });
  });

  it('keeps the source name as an alias unless the target already has that spelling', () => {
    expect(aliasForMergedName('ACME', 'Acme Foods')).toBe('ACME');
    expect(aliasForMergedName('ACME', 'Acme')).toBeNull();
    expect(aliasForMergedName(' acme ', 'ACME')).toBeNull();
  });
});

describe('the A to Z grouping', () => {
  it.each([
    ['Acme', 'A'],
    ['  zeta', 'Z'],
    ['Éclair', 'E'],
    ['"Quoted" brand', 'Q'],
    ['7-Eleven', '#'],
    ['مندا', '#'],
    ['', '#'],
  ])('puts %j in section %s', (name, letter) => {
    expect(azLetterOf(name)).toBe(letter);
  });

  it('sorts sections A to Z then #, and brands by name without regard to case', () => {
    const brands = [
      { name: 'zeta', slug: 'zeta' },
      { name: '7-Eleven', slug: '7-eleven' },
      { name: 'acme', slug: 'acme-2' },
      { name: 'Acme', slug: 'acme' },
      { name: 'Bravo', slug: 'bravo' },
      { name: 'Ábaco', slug: 'abaco' },
    ];
    const grouped = groupBrandsAZ(brands);
    expect(grouped.map((section) => section.letter)).toEqual(['A', 'B', 'Z', '#']);
    expect(grouped[0]!.brands.map((brand) => brand.slug)).toEqual(['abaco', 'acme', 'acme-2']);
  });

  it('is empty for no brand', () => {
    expect(groupBrandsAZ([])).toEqual([]);
  });
});

describe('the texts of a brand (brands upgrade PR 3.1)', () => {
  const ZWNJ = '\u200c';

  it('keeps the joiners Persian is written with and still refuses hidden characters', () => {
    const persian = `چای${ZWNJ}های ایرانی`;
    expect(parseBrandContent({ name: 'Acme', summary: `  ${persian} ` })).toMatchObject({
      ok: true,
      value: { summary: persian },
    });
    expect(parseBrandContent({ name: 'Acme', summary: ZWNJ })).toMatchObject({
      ok: true,
      value: { summary: null },
    });
    expect(parseBrandContent({ name: 'Acme', summary: 'a\u202eb' })).toEqual({
      ok: false,
      error: [{ path: 'summary', code: 'chars' }],
    });
    // A name stays strict: two names that look alike must not differ by a hidden character.
    expect(parseBrandContent({ name: `Ac${ZWNJ}me` }).ok).toBe(false);
  });

  it('reads the search texts: English, within the limits, noindex said', () => {
    expect(parseBrandSeo({ title: ' Acme  tea ', description: '', noindex: true })).toEqual({
      ok: true,
      value: { title: 'Acme tea', description: null, noindex: true },
    });
    expect(
      parseBrandSeo({ title: 'x'.repeat(61), description: 'چای', noindex: 'no', extra: 1 }),
    ).toEqual({
      ok: false,
      error: [
        { path: 'seo.extra', code: 'unknown' },
        { path: 'seo.title', code: 'too-long' },
        { path: 'seo.noindex', code: 'type' },
        { path: 'seo.description', code: 'english-only' },
      ],
    });
    expect(parseBrandSeo({ title: 'bad', noindex: false }, (text) => text === 'bad')).toEqual({
      ok: false,
      error: [{ path: 'seo.title', code: 'blocked-term' }],
    });
    expect(parseBrandSeo(null)).toEqual({ ok: false, error: [{ path: 'seo', code: 'type' }] });
  });

  it('reads the focus point as whole percents', () => {
    expect(parseBrandFocus({ x: 0, y: 100 })).toEqual({ ok: true, value: { x: 0, y: 100 } });
    for (const [x, code] of [
      [-1, 'range'],
      [101, 'range'],
      [1.5, 'range'],
      ['5', 'type'],
      [undefined, 'required'],
    ] as const) {
      expect(parseBrandFocus({ x, y: 1 })).toEqual({
        ok: false,
        error: [{ path: 'headerFocus.x', code }],
      });
    }
  });

  it('reads translations by language and never removes one by accident', () => {
    const rules = { writable: ['en', 'fa', 'ar'], sourceLocale: 'en' };
    const fingerprint = 'a'.repeat(64);
    expect(
      parseBrandTexts(
        [
          { locale: 'fa', summary: ' متن ', sourceFingerprint: fingerprint },
          { locale: 'ar', summary: null },
        ],
        rules,
      ),
    ).toEqual({
      ok: true,
      value: [
        { locale: 'fa', summary: 'متن', sourceFingerprint: fingerprint },
        { locale: 'ar', summary: null, sourceFingerprint: null },
      ],
    });
    for (const [item, problem] of [
      [
        { locale: 'en', summary: 'x' },
        { path: 'texts.0.locale', code: 'source-language' },
      ],
      [
        { locale: 'tr', summary: 'x' },
        { path: 'texts.0.locale', code: 'not-writable' },
      ],
      [{ summary: 'x' }, { path: 'texts.0.locale', code: 'required' }],
      [{ locale: 'fa' }, { path: 'texts.fa.summary', code: 'required' }],
      [
        { locale: 'fa', summary: 'x'.repeat(1001) },
        { path: 'texts.fa.summary', code: 'too-long' },
      ],
      [
        { locale: 'fa', summary: 'x', extra: 1 },
        { path: 'texts.fa.extra', code: 'unknown' },
      ],
      [
        { locale: 'fa', summary: 'x', sourceFingerprint: 'nope' },
        { path: 'texts.fa.sourceFingerprint', code: 'format' },
      ],
    ] as const) {
      expect(parseBrandTexts([item], rules)).toEqual({ ok: false, error: [problem] });
    }
    expect(
      parseBrandTexts(
        [
          { locale: 'fa', summary: 'x' },
          { locale: 'fa', summary: 'y' },
        ],
        rules,
      ),
    ).toEqual({ ok: false, error: [{ path: 'texts.1.locale', code: 'duplicate' }] });
    expect(parseBrandTexts({}, rules).ok).toBe(false);
  });

  it('dates the source text and moves the focus point back to the centre with a new header', () => {
    const brand = active();
    const edited = brand.edit({
      content: content({ headerImageId: 'h1' }),
      focus: { x: 10, y: 20 },
      seo: { title: 'Fuji', description: null, noindex: true },
      now: T1,
    });
    if (!edited.ok) throw new Error(edited.error.code);
    expect(edited.value.state).toMatchObject({
      headerFocus: { x: 10, y: 20 },
      seo: { title: 'Fuji', noindex: true },
      summaryChangedAt: null,
    });
    const kept = Brand.restore(edited.value.state).edit({
      content: content({ headerImageId: 'h1', summary: 'Tea' }),
      now: T1,
    });
    if (!kept.ok) throw new Error(kept.error.code);
    expect(kept.value.state).toMatchObject({
      headerFocus: { x: 10, y: 20 },
      seo: { title: 'Fuji', noindex: true },
      summaryChangedAt: T1,
    });
    const swapped = Brand.restore(kept.value.state).edit({
      content: content({ headerImageId: 'h2', summary: 'Tea' }),
      now: T1,
    });
    expect(swapped.ok && swapped.value.state.headerFocus).toEqual({ x: 50, y: 50 });
  });
});
