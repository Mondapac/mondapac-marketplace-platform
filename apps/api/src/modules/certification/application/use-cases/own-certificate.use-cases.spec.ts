import { Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import sharp from 'sharp';
import {
  fakeCounterKeys,
  fakeIndexKeys,
  FakeCipher,
  MemoryActivities,
  MemoryCertificates,
  MemoryCounters,
  MemoryOutbox,
  MemoryTypeCatalog,
  MemoryVault,
  passThroughUnitOfWork,
  zonesOf,
} from '../../../../../test/support/certification-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { StaleAggregateError } from '../../../../platform/unit-of-work/errors';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { ApplicationLimits } from '../../domain/type-limits';
import { MarketConfigExpiryPolicy } from '../../infrastructure/market-config-expiry-policy';
import { CheckedInReviewPolicy } from '../../infrastructure/review-policy/checked-in-review-policy';
import { SharpDocumentIntake } from '../../infrastructure/sharp-document-intake';
import type { RequirementKind, TypeRequirement } from '../../domain/type-requirement';
import type { CertificateFieldCipher } from '../ports/document-ports';
import { ownerOf, type OwnCertificateDependencies } from '../own/own-certificate.shared';
import { OwnCertificateCreate } from './own-certificate-create.use-case';
import { OwnCertificateDeleteDraft } from './own-certificate-delete-draft.use-case';
import { OwnCertificateDocumentRead } from './own-certificate-document-read.use-case';
import { OwnCertificateOptions } from './own-certificate-options.use-case';
import { OwnCertificateRead } from './own-certificate-read.use-case';
import { OwnCertificateRemoveDocument } from './own-certificate-remove-document.use-case';
import { OwnCertificateSaveDraft } from './own-certificate-save-draft.use-case';
import { OwnCertificateSubmit } from './own-certificate-submit.use-case';
import { OwnCertificateUploadDocument } from './own-certificate-upload-document.use-case';
import { OwnCertificateWithdraw } from './own-certificate-withdraw.use-case';
import { OwnCertificatesList } from './own-certificates-list.use-case';

// The seller side of a certificate in memory (certification design 3, 7; slices 3 to 5), on both
// Market fixtures with the real gate and the real file intake. The SQL is in
// test/db/certification-seller-certificate.db-spec.ts, the routes in
// test/certification-seller-certificates.e2e.spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const admitAll: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
const gate = createUseCaseGate(markets, admitAll);
const reviewPolicies = new CheckedInReviewPolicy();
const T0 = Temporal.Instant.from('2026-10-16T00:00:00Z');

const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj <</Type /Pages /Count 1>> endobj\n2 0 obj <</Type /Page>> endobj\n%%EOF\n',
);
const JS_PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj <</Type /Pages /Count 1>> endobj\n2 0 obj <</Type /Page /AA <</S /JavaScript>>>> endobj\n%%EOF\n',
);
const b64 = (bytes: Buffer): string => bytes.toString('base64');
const png = (color: string): Promise<Buffer> =>
  sharp({ create: { width: 8, height: 8, channels: 3, background: color } })
    .png()
    .toBuffer();

describe.each(['AU', 'ZZ'] as const)('own certificates in market %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');

  function rig(
    options: {
      draftQuotaBytes?: number;
      zone?: string | null;
      /** The zone of the seller's address, when it is not the store's. */
      addressZone?: string;
      limits?: Partial<ApplicationLimits>;
      /** Limits of the self-declared type; they give it an expiry date. */
      veganLimits?: Partial<ApplicationLimits>;
    } = {},
  ) {
    const clock = new FixedClock(T0);
    const ids = new SequenceIdGenerator(clock);
    const sellerId = ids.next<'Seller'>();
    const otherSeller = ids.next<'Seller'>();
    const certificates = new MemoryCertificates();
    const types = new MemoryTypeCatalog();
    const counters = new MemoryCounters();
    const vault = new MemoryVault();
    const outbox = new MemoryOutbox();
    const cipher = new FakeCipher();
    const activities = new MemoryActivities();

    const halal = {
      typeId: ids.next<'CertificationType'>(),
      code: 'halal',
      status: 'active' as const,
      revisionId: ids.next<'CertificationTypeRevision'>(),
      verificationMode: 'THIRD_PARTY_DOCUMENT' as const,
      requiresIssuerRegistry: true,
      requiresDocument: true,
      requiresExpiry: true,
      names: { en: 'Halal' },
      guides: { en: 'Ask your body first.' },
      requirements: [
        {
          key: 'site',
          kind: 'short-text' as const,
          required: false,
          locales: { en: { title: 'Name of the site', help: null } },
          choices: [],
        },
      ],
    };
    const vegan = {
      ...halal,
      typeId: ids.next<'CertificationType'>(),
      code: 'vegan',
      revisionId: ids.next<'CertificationTypeRevision'>(),
      verificationMode: 'SELF_DECLARATION' as const,
      requiresIssuerRegistry: false,
      requiresDocument: false,
      requiresExpiry: options.veganLimits !== undefined,
      names: { en: 'Vegan' },
      guides: {},
      requirements: [],
    };
    const retired = {
      ...halal,
      typeId: ids.next<'CertificationType'>(),
      code: 'kosher',
      status: 'inactive' as const,
      revisionId: ids.next<'CertificationTypeRevision'>(),
    };
    for (const type of [halal, vegan, retired]) {
      const limits =
        type === halal ? options.limits : type === vegan ? options.veganLimits : undefined;
      types.addType(market, limits === undefined ? type : { ...type, limits });
      certificates.typeCodes.set(type.typeId, type.code);
    }
    const activeIssuer = {
      id: ids.next<'Issuer'>(),
      typeId: halal.typeId,
      displayName: 'Halal Authority',
      state: 'active' as const,
    };
    const closedIssuer = {
      id: ids.next<'Issuer'>(),
      typeId: halal.typeId,
      displayName: 'Old Authority',
      state: 'derecognised' as const,
    };
    const veganIssuer = { ...activeIssuer, id: ids.next<'Issuer'>(), typeId: vegan.typeId };
    for (const issuer of [activeIssuer, closedIssuer, veganIssuer]) types.addIssuer(market, issuer);

    const zone = options.zone === undefined ? 'Australia/Brisbane' : options.zone;
    const deps: OwnCertificateDependencies = {
      unitOfWork: passThroughUnitOfWork,
      certificates,
      types,
      vault,
      intake: new SharpDocumentIntake(),
      cipher,
      counters,
      counterKeys: fakeCounterKeys,
      indexKeys: fakeIndexKeys,
      zones: zonesOf({
        [sellerId]: { zone, addressZone: options.addressZone ?? zone },
        [otherSeller]: { zone, addressZone: zone },
      }),
      outbox,
      clock,
      ids,
      draftQuotaBytes: options.draftQuotaBytes ?? 200 * 1024 * 1024,
      expiryPolicies: new MarketConfigExpiryPolicy(markets),
      reviewPolicies,
      activities,
    };

    const contextOf = (
      seller: Id<'Seller'> | null = sellerId,
      population: 'seller' | 'customer' | 'admin' = 'seller',
    ): CallContext =>
      testCallContext(
        market,
        testAuthenticatedActor(market, {
          population,
          accountId: ids.next<'Account'>(),
          sessionId: ids.next<'Session'>(),
          sellerId: population === 'seller' ? seller : null,
        }),
      );

    const useCases = {
      create: new OwnCertificateCreate(gate, deps),
      saveDraft: new OwnCertificateSaveDraft(gate, deps),
      deleteDraft: new OwnCertificateDeleteDraft(gate, deps),
      upload: new OwnCertificateUploadDocument(gate, deps),
      remove: new OwnCertificateRemoveDocument(gate, deps),
      submit: new OwnCertificateSubmit(gate, deps),
      withdraw: new OwnCertificateWithdraw(gate, deps),
      list: new OwnCertificatesList(gate, deps),
      read: new OwnCertificateRead(gate, deps),
      readDocument: new OwnCertificateDocumentRead(gate, deps),
      options: new OwnCertificateOptions(gate, deps),
    };
    return {
      clock,
      sellerId,
      otherSeller,
      certificates,
      types,
      activities,
      counters,
      vault,
      outbox,
      deps,
      halal,
      vegan,
      activeIssuer,
      closedIssuer,
      veganIssuer,
      contextOf,
      ...useCases,
    };
  }
  type Rig = ReturnType<typeof rig>;

  async function unwrap<T, E>(promise: Promise<Result<T, E>>): Promise<T> {
    const result = await promise;
    if (!result.ok) throw new Error(`unexpected refusal: ${JSON.stringify(result.error)}`);
    return result.value;
  }

  const draftOf = (r: Rig, overrides: Record<string, unknown> = {}) => ({
    issuerId: r.activeIssuer.id,
    certificateNumber: 'HC-2026-001',
    issueDate: '2026-01-01',
    expiryDate: '2027-12-31',
    selfDeclared: null,
    selfDeclarationNote: null,
    ...overrides,
  });

  async function newHalal(r: Rig): Promise<string> {
    const created = await unwrap(r.create.execute(r.contextOf(), { typeCode: 'halal' }));
    return created.certificateId;
  }

  async function completeHalal(r: Rig): Promise<string> {
    const certificateId = await newHalal(r);
    await unwrap(r.saveDraft.execute(r.contextOf(), { certificateId, draft: draftOf(r) }));
    await unwrap(r.upload.execute(r.contextOf(), { certificateId, data: b64(PDF) }));
    return certificateId;
  }

  /** A seller context carrying the reserved acting-as marker (Login as Seller). */
  const actingAs = (context: CallContext): CallContext =>
    ({
      ...context,
      actor: { ...context.actor, actingAs: { accountId: 'x', sellerId: 'y' } },
    }) as unknown as CallContext;

  describe('the owner of a call', () => {
    it('reads the seller from the actor, and refuses an acting-as session for a write only', () => {
      const r = rig();
      const context = r.contextOf();
      expect(ownerOf(context, { write: true })).toMatchObject({ sellerId: r.sellerId });
      expect(ownerOf(actingAs(context), { write: true })).toBeNull();
      expect(ownerOf(actingAs(context), { write: false })).toMatchObject({ sellerId: r.sellerId });
      expect(ownerOf(r.contextOf(null, 'customer'), { write: false })).toBeNull();
      expect(ownerOf(r.contextOf(null, 'admin'), { write: false })).toBeNull();
    });
  });

  describe('access declarations', () => {
    it('names every use case and needs the view or manage key', () => {
      const rules = [
        [OwnCertificateCreate, 'certification.own-certificate-create', 'manage'],
        [OwnCertificateSaveDraft, 'certification.own-certificate-save-draft', 'manage'],
        [OwnCertificateDeleteDraft, 'certification.own-certificate-delete-draft', 'manage'],
        [OwnCertificateUploadDocument, 'certification.own-certificate-upload-document', 'manage'],
        [OwnCertificateRemoveDocument, 'certification.own-certificate-remove-document', 'manage'],
        [OwnCertificateSubmit, 'certification.own-certificate-submit', 'manage'],
        [OwnCertificateWithdraw, 'certification.own-certificate-withdraw', 'manage'],
        [OwnCertificatesList, 'certification.own-certificates-list', 'view'],
        [OwnCertificateRead, 'certification.own-certificate-read', 'view'],
        [OwnCertificateDocumentRead, 'certification.own-certificate-document-read', 'view'],
        [OwnCertificateOptions, 'certification.own-certificate-options', 'view'],
      ] as const;
      // What an admin who looks at the seller's panel may read (ADR-0088): never a document.
      const readInVisit: readonly unknown[] = [
        OwnCertificatesList,
        OwnCertificateRead,
        OwnCertificateOptions,
      ];
      for (const [type, name, key] of rules) {
        expect(type.access).toEqual({
          name,
          rule: { kind: 'permissions', allOf: [`certification.own-certificate.${key}`] },
          whenSellerNotApproved: 'allow',
          ...(readInVisit.includes(type) ? { whenActingAs: 'allow' } : {}),
        });
      }
    });
  });

  describe('create', () => {
    it('starts an empty draft of an active type', async () => {
      const r = rig();
      const created = await unwrap(r.create.execute(r.contextOf(), { typeCode: 'halal' }));
      expect(created).toMatchObject({
        typeCode: 'halal',
        status: 'draft',
        recordStatus: 'draft',
        editable: true,
        deletable: true,
        withdrawable: false,
      });
      expect(r.certificates.certificates.size).toBe(1);
    });

    it('refuses a second open certificate of the same type, not of another type', async () => {
      const r = rig();
      await newHalal(r);
      await expect(r.create.execute(r.contextOf(), { typeCode: 'halal' })).resolves.toEqual({
        ok: false,
        error: { code: 'certificate.exists' },
      });
      await unwrap(r.create.execute(r.contextOf(), { typeCode: 'vegan' }));
    });

    it('gives another seller their own certificate of the same type', async () => {
      const r = rig();
      await newHalal(r);
      await unwrap(r.create.execute(r.contextOf(r.otherSeller), { typeCode: 'halal' }));
      expect(r.certificates.certificates.size).toBe(2);
    });

    it('refuses an unknown type, an inactive type and a malformed code', async () => {
      const r = rig();
      await expect(r.create.execute(r.contextOf(), { typeCode: 'nope' })).resolves.toEqual({
        ok: false,
        error: { code: 'type.not-found' },
      });
      await expect(r.create.execute(r.contextOf(), { typeCode: 'kosher' })).resolves.toEqual({
        ok: false,
        error: { code: 'type.inactive' },
      });
      await expect(
        r.create.execute(r.contextOf(), { typeCode: 'Not A Code!' }),
      ).resolves.toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
    });

    it('refuses a customer, an admin and an acting-as session', async () => {
      const r = rig();
      for (const context of [
        r.contextOf(null, 'customer'),
        r.contextOf(null, 'admin'),
        actingAs(r.contextOf()),
      ]) {
        const result = await r.create.execute(context, { typeCode: 'halal' });
        expect(result.ok).toBe(false);
      }
      expect(r.certificates.certificates.size).toBe(0);
    });
  });

  describe('save draft', () => {
    it('keeps the number and the note encrypted and gives the draft back in clear', async () => {
      const r = rig();
      const certificateId = await newHalal(r);
      const saved = await unwrap(
        r.saveDraft.execute(r.contextOf(), {
          certificateId,
          draft: draftOf(r, { selfDeclarationNote: 'a private note' }),
        }),
      );
      expect(saved.draft).toEqual({
        issuerId: r.activeIssuer.id,
        certificateNumber: 'HC-2026-001',
        issueDate: '2026-01-01',
        expiryDate: '2027-12-31',
        selfDeclared: null,
        selfDeclarationNote: 'a private note',
      });
      const stored = r.certificates.certificates.get(certificateId)!;
      expect(stored.draft.certificateNumberCiphertext).toMatch(/^v1\./);
      expect(JSON.stringify(stored.draft)).not.toContain('HC-2026-001');
      expect(JSON.stringify(stored.draft)).not.toContain('a private note');
      expect(stored.version).toBe(2);
    });

    it('overwrites the whole draft: null clears a field', async () => {
      const r = rig();
      const certificateId = await newHalal(r);
      await unwrap(r.saveDraft.execute(r.contextOf(), { certificateId, draft: draftOf(r) }));
      const cleared = await unwrap(
        r.saveDraft.execute(r.contextOf(), {
          certificateId,
          draft: draftOf(r, { certificateNumber: null, issuerId: null }),
        }),
      );
      expect(cleared.draft).toMatchObject({ certificateNumber: null, issuerId: null });
    });

    it('refuses a malformed draft with the fields', async () => {
      const r = rig();
      const certificateId = await newHalal(r);
      const result = await r.saveDraft.execute(r.contextOf(), {
        certificateId,
        draft: draftOf(r, { expiryDate: 'tomorrow' }),
      });
      expect(result).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'expiryDate', code: 'format' }] },
      });
    });

    it('refuses an issuer that is unknown, of another type, or on a type with no registry', async () => {
      const r = rig();
      const halalId = await newHalal(r);
      const unknownIssuer = '01990000-0000-7000-8000-0000000fffff';
      const unknown = await r.saveDraft.execute(r.contextOf(), {
        certificateId: halalId,
        draft: draftOf(r, { issuerId: unknownIssuer }),
      });
      expect(unknown).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
      const wrongType = await r.saveDraft.execute(r.contextOf(), {
        certificateId: halalId,
        draft: draftOf(r, { issuerId: r.veganIssuer.id }),
      });
      expect(wrongType).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
      const veganId = (await unwrap(r.create.execute(r.contextOf(), { typeCode: 'vegan' })))
        .certificateId;
      const noRegistry = await r.saveDraft.execute(r.contextOf(), {
        certificateId: veganId,
        draft: draftOf(r, { issuerId: r.veganIssuer.id }),
      });
      expect(noRegistry).toMatchObject({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'issuerId' }] },
      });
    });

    it("does not show another seller's certificate: the same refusal as an unknown id", async () => {
      const r = rig();
      const certificateId = await newHalal(r);
      const foreign = await r.saveDraft.execute(r.contextOf(r.otherSeller), {
        certificateId,
        draft: draftOf(r),
      });
      const unknown = await r.saveDraft.execute(r.contextOf(), {
        certificateId: '01990000-0000-7000-8000-0000000eeeee',
        draft: draftOf(r),
      });
      expect(foreign).toEqual({ ok: false, error: { code: 'certificate.not-found' } });
      expect(unknown).toEqual(foreign);
    });

    it('answers a conflict when the record moved under the save', async () => {
      const r = rig();
      const certificateId = await newHalal(r);
      r.certificates.failNextWrite = new StaleAggregateError('seller-certification', certificateId);
      const result = await r.saveDraft.execute(r.contextOf(), { certificateId, draft: draftOf(r) });
      expect(result).toEqual({ ok: false, error: { code: 'conflict.stale' } });
    });

    it('throttles the 61st save of an account in a minute, and not another account', async () => {
      const r = rig();
      const certificateId = await newHalal(r);
      const account = r.contextOf();
      for (let i = 0; i < 60; i += 1) {
        const saved = await r.saveDraft.execute(account, { certificateId, draft: draftOf(r) });
        expect(saved.ok).toBe(true);
      }
      const last = await r.saveDraft.execute(account, { certificateId, draft: draftOf(r) });
      expect(last).toMatchObject({ ok: false, error: { code: 'request.throttled' } });
      await expect(
        r.saveDraft.execute(r.contextOf(), { certificateId, draft: draftOf(r) }),
      ).resolves.toMatchObject({ ok: true });
    });
  });

  describe('files', () => {
    it('accepts a PDF and a PNG, stores them in the vault and counts the quota', async () => {
      const r = rig();
      const certificateId = await newHalal(r);
      const first = await unwrap(
        r.upload.execute(r.contextOf(), { certificateId, data: b64(PDF) }),
      );
      const second = await unwrap(
        r.upload.execute(r.contextOf(), { certificateId, data: b64(await png('#336699')) }),
      );
      expect(first).toMatchObject({ position: 1, mediaType: 'application/pdf', pageCount: 1 });
      expect(second).toMatchObject({ position: 2, mediaType: 'image/png', pageCount: null });
      expect(r.vault.objects.size).toBe(2);
      for (const key of r.vault.objects.keys()) {
        expect(key).toBe(`certification/${r.sellerId}/${key.split('/').pop()}`);
      }
      expect(r.certificates.quotas.get(r.sellerId)).toBe(
        r.certificates.documents.get(first.documentId)!.byteSize +
          r.certificates.documents.get(second.documentId)!.byteSize,
      );
    });

    it('refuses a PDF with a script and stores nothing', async () => {
      const r = rig();
      const certificateId = await newHalal(r);
      const result = await r.upload.execute(r.contextOf(), { certificateId, data: b64(JS_PDF) });
      expect(result).toEqual({ ok: false, error: { code: 'file.active-content' } });
      expect(r.vault.objects.size).toBe(0);
      expect(r.certificates.documents.size).toBe(0);
      expect(r.certificates.quotas.get(r.sellerId) ?? 0).toBe(0);
    });

    it('refuses bytes with the wrong magic and a file over 10 MiB', async () => {
      const r = rig();
      const certificateId = await newHalal(r);
      await expect(
        r.upload.execute(r.contextOf(), { certificateId, data: b64(Buffer.from('plain text')) }),
      ).resolves.toEqual({ ok: false, error: { code: 'file.unsupported-type' } });
      const big = Buffer.concat([PDF, Buffer.alloc(10 * 1024 * 1024)]);
      await expect(
        r.upload.execute(r.contextOf(), { certificateId, data: b64(big) }),
      ).resolves.toEqual({ ok: false, error: { code: 'file.too-large' } });
      expect(r.vault.objects.size).toBe(0);
    });

    it('refuses text that is not base64', async () => {
      const r = rig();
      const certificateId = await newHalal(r);
      await expect(
        r.upload.execute(r.contextOf(), { certificateId, data: 'not base64!!' }),
      ).resolves.toMatchObject({ ok: false, error: { code: 'validation.failed' } });
      await expect(
        r.upload.execute(r.contextOf(), { certificateId, data: '' }),
      ).resolves.toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    });

    it('allows at most 10 files on a certificate', async () => {
      const r = rig();
      const certificateId = await newHalal(r);
      for (let i = 0; i < 10; i += 1) {
        await unwrap(r.upload.execute(r.contextOf(), { certificateId, data: b64(PDF) }));
      }
      await expect(
        r.upload.execute(r.contextOf(), { certificateId, data: b64(PDF) }),
      ).resolves.toEqual({ ok: false, error: { code: 'document.limit-reached' } });
      expect(r.vault.objects.size).toBe(10);
    });

    it('holds a seller to the draft quota and discards the object of a refused file', async () => {
      const r = rig({ draftQuotaBytes: PDF.length + 10 });
      const certificateId = await newHalal(r);
      await unwrap(r.upload.execute(r.contextOf(), { certificateId, data: b64(PDF) }));
      await expect(
        r.upload.execute(r.contextOf(), { certificateId, data: b64(PDF) }),
      ).resolves.toEqual({ ok: false, error: { code: 'draft-quota.exceeded' } });
      expect(r.vault.objects.size).toBe(1);
    });

    it('limits an unapproved seller (no zone) to 10 uploads a day, an approved one to 30', async () => {
      const unapproved = rig({ zone: null });
      const idA = await newHalal(unapproved);
      let result: Result<unknown, { code: string }> = { ok: true, value: null };
      for (let i = 0; i < 11; i += 1) {
        result = await unapproved.upload.execute(unapproved.contextOf(), {
          certificateId: idA,
          data: b64(JS_PDF),
        });
      }
      expect(result).toMatchObject({ ok: false, error: { code: 'request.throttled' } });

      const approved = rig();
      const idB = await newHalal(approved);
      for (let i = 0; i < 30; i += 1) {
        result = await approved.upload.execute(approved.contextOf(), {
          certificateId: idB,
          data: b64(JS_PDF),
        });
        expect(result).toMatchObject({ error: { code: 'file.active-content' } });
      }
      result = await approved.upload.execute(approved.contextOf(), {
        certificateId: idB,
        data: b64(JS_PDF),
      });
      expect(result).toMatchObject({ ok: false, error: { code: 'request.throttled' } });
    });

    it("keeps one seller's file away from another seller", async () => {
      const r = rig();
      const certificateId = await newHalal(r);
      await expect(
        r.upload.execute(r.contextOf(r.otherSeller), { certificateId, data: b64(PDF) }),
      ).resolves.toEqual({ ok: false, error: { code: 'certificate.not-found' } });
    });

    it('removes a file, discards its object and gives its bytes back', async () => {
      const r = rig();
      const certificateId = await newHalal(r);
      const file = await unwrap(r.upload.execute(r.contextOf(), { certificateId, data: b64(PDF) }));
      await unwrap(r.remove.execute(r.contextOf(), { certificateId, documentId: file.documentId }));
      expect(r.vault.objects.size).toBe(0);
      expect(r.certificates.documents.size).toBe(0);
      expect(r.certificates.quotas.get(r.sellerId)).toBe(0);
      await expect(
        r.remove.execute(r.contextOf(), { certificateId, documentId: file.documentId }),
      ).resolves.toEqual({ ok: false, error: { code: 'document.not-found' } });
    });

    it('gives the bytes back to the owner only', async () => {
      const r = rig();
      const certificateId = await newHalal(r);
      const file = await unwrap(r.upload.execute(r.contextOf(), { certificateId, data: b64(PDF) }));
      const read = await unwrap(
        r.readDocument.execute(r.contextOf(), { certificateId, documentId: file.documentId }),
      );
      expect(read.contentType).toBe('application/pdf');
      expect(read.bytes.equals(PDF)).toBe(true);
      await expect(
        r.readDocument.execute(r.contextOf(r.otherSeller), {
          certificateId,
          documentId: file.documentId,
        }),
      ).resolves.toEqual({ ok: false, error: { code: 'document.not-found' } });
    });

    it('cannot open a file after the seller key was destroyed', async () => {
      const r = rig();
      const certificateId = await newHalal(r);
      const file = await unwrap(r.upload.execute(r.contextOf(), { certificateId, data: b64(PDF) }));
      r.vault.destroyed.add(r.sellerId);
      const result = await r.readDocument.execute(r.contextOf(), {
        certificateId,
        documentId: file.documentId,
      });
      expect(result.ok).toBe(false);
    });
  });

  describe('submit', () => {
    it('names what is missing', async () => {
      const r = rig();
      const certificateId = await newHalal(r);
      const result = await r.submit.execute(r.contextOf(), { certificateId });
      expect(result).toEqual({
        ok: false,
        error: {
          code: 'certificate.incomplete',
          fields: [
            { path: 'issuerId', code: 'required' },
            { path: 'certificateNumber', code: 'required' },
            { path: 'expiryDate', code: 'required' },
            { path: 'documents', code: 'required' },
          ],
        },
      });
    });

    it('freezes the draft into a submission, goes in review and records history and the event', async () => {
      const r = rig();
      const certificateId = await completeHalal(r);
      const submitted = await unwrap(r.submit.execute(r.contextOf(), { certificateId }));
      expect(submitted).toMatchObject({ certificateId, kind: 'initial' });

      const [submission] = r.certificates.submissions;
      expect(submission!.write).toMatchObject({
        certificateId,
        sellerId: r.sellerId,
        typeId: r.halal.typeId,
        typeRevisionId: r.halal.revisionId,
        submissionNo: 1,
        kind: 'initial',
        issuerId: r.activeIssuer.id,
        submittedZone: 'Australia/Brisbane',
        fromStatus: 'draft',
        toStatus: 'in-review',
      });
      expect(submission!.write.certificateNumberCiphertext).toMatch(/^v1\./);
      expect(submission!.write.contentHash).toMatch(/^hmac-sha256:[0-9a-f]{64}$/);
      expect(submission!.write.documents).toHaveLength(1);
      expect(submission!.write.answers).toEqual([]);
      const root = r.certificates.certificates.get(certificateId)!;
      expect(root.status).toBe('in-review');
      expect(root.pendingSubmissionId).toBe(submission!.write.submissionId);
      expect(r.certificates.history).toEqual([
        {
          certificateId,
          fromStatus: 'draft',
          toStatus: 'in-review',
          submissionId: submission!.write.submissionId,
          reasonCode: null,
        },
      ]);
      expect(r.outbox.events).toHaveLength(1);
      expect(r.outbox.events[0]).toMatchObject({
        type: 'certification.seller-certification-submitted.v1',
        aggregateId: certificateId,
        payload: {
          sellerCertificationId: certificateId,
          sellerId: r.sellerId,
          submissionId: submission!.write.submissionId,
          kind: 'initial',
        },
      });
      // The files joined a submission: they no longer count against the draft quota.
      expect(r.certificates.quotas.get(r.sellerId)).toBe(0);
    });

    it('refuses a second submit while one is pending, and unconfirmed edits to the draft', async () => {
      const r = rig();
      const certificateId = await completeHalal(r);
      await unwrap(r.submit.execute(r.contextOf(), { certificateId }));
      await expect(r.submit.execute(r.contextOf(), { certificateId })).resolves.toEqual({
        ok: false,
        error: { code: 'certificate.has-pending-submission' },
      });
      // Withdraw by edit (slice 8): a change needs the seller's confirmation first.
      await expect(
        r.saveDraft.execute(r.contextOf(), {
          certificateId,
          draft: draftOf(r, { certificateNumber: 'HC-2026-009' }),
        }),
      ).resolves.toEqual({ ok: false, error: { code: 'certificate.edit-withdraws-submission' } });
      await expect(
        r.upload.execute(r.contextOf(), { certificateId, data: b64(PDF) }),
      ).resolves.toEqual({ ok: false, error: { code: 'certificate.edit-withdraws-submission' } });
    });

    it('refuses an issuer that is no longer active', async () => {
      const r = rig();
      const certificateId = await newHalal(r);
      await unwrap(
        r.saveDraft.execute(r.contextOf(), {
          certificateId,
          draft: draftOf(r, { issuerId: r.closedIssuer.id }),
        }),
      ).catch(() => undefined);
      // A closed issuer cannot be picked, so move the issuer's state after the pick.
      await unwrap(r.saveDraft.execute(r.contextOf(), { certificateId, draft: draftOf(r) }));
      await unwrap(r.upload.execute(r.contextOf(), { certificateId, data: b64(PDF) }));
      const picked = await r.deps.types.issuer(market, r.activeIssuer.id);
      Object.assign(picked!, { state: 'derecognised' });
      await expect(r.submit.execute(r.contextOf(), { certificateId })).resolves.toEqual({
        ok: false,
        error: { code: 'issuer.not-active' },
      });
    });

    it('refuses a certificate that already expired in the seller zone', async () => {
      const r = rig();
      const certificateId = await newHalal(r);
      await unwrap(
        r.saveDraft.execute(r.contextOf(), {
          certificateId,
          draft: draftOf(r, { issueDate: '2025-01-01', expiryDate: '2026-10-15' }),
        }),
      );
      await unwrap(r.upload.execute(r.contextOf(), { certificateId, data: b64(PDF) }));
      await expect(r.submit.execute(r.contextOf(), { certificateId })).resolves.toEqual({
        ok: false,
        error: { code: 'certificate.expired' },
      });
    });

    it('judges the expiry in the seller zone, not in UTC', async () => {
      // 2026-10-16T00:00Z is 10:00 on the 16th in Brisbane: the 15th has ended there. In Honolulu
      // it is still the 15th (14:00), so a certificate that expires on the 15th is still valid.
      const r = rig({ zone: 'Pacific/Honolulu' });
      const certificateId = await newHalal(r);
      await unwrap(
        r.saveDraft.execute(r.contextOf(), {
          certificateId,
          draft: draftOf(r, { issueDate: '2025-01-01', expiryDate: '2026-10-15' }),
        }),
      );
      await unwrap(r.upload.execute(r.contextOf(), { certificateId, data: b64(PDF) }));
      await expect(r.submit.execute(r.contextOf(), { certificateId })).resolves.toMatchObject({
        ok: true,
      });
    });

    it('refuses a seller with no zone', async () => {
      const r = rig({ zone: null });
      const certificateId = await completeHalal(r);
      await expect(r.submit.execute(r.contextOf(), { certificateId })).resolves.toEqual({
        ok: false,
        error: { code: 'seller.zone-missing' },
      });
    });

    it('takes a self-declaration with the tick alone and keeps no number or issuer', async () => {
      const r = rig();
      const created = await unwrap(r.create.execute(r.contextOf(), { typeCode: 'vegan' }));
      await expect(
        r.submit.execute(r.contextOf(), { certificateId: created.certificateId }),
      ).resolves.toMatchObject({
        ok: false,
        error: { code: 'certificate.incomplete', fields: [{ path: 'selfDeclared' }] },
      });
      await unwrap(
        r.saveDraft.execute(r.contextOf(), {
          certificateId: created.certificateId,
          draft: draftOf(r, { issuerId: null, selfDeclared: true, expiryDate: null }),
        }),
      );
      await unwrap(r.submit.execute(r.contextOf(), { certificateId: created.certificateId }));
      const write = r.certificates.submissions[0]!.write;
      expect(write).toMatchObject({
        issuerId: null,
        certificateNumberCiphertext: null,
        selfDeclared: true,
        kind: 'initial',
      });
    });

    it('allows five submissions a day per certificate, and no more', async () => {
      const r = rig();
      const certificateId = await completeHalal(r);
      for (let i = 0; i < 5; i += 1) {
        await unwrap(r.submit.execute(r.contextOf(), { certificateId }));
        await unwrap(r.withdraw.execute(r.contextOf(), { certificateId }));
      }
      await expect(r.submit.execute(r.contextOf(), { certificateId })).resolves.toMatchObject({
        ok: false,
        error: { code: 'request.throttled' },
      });
      expect(r.certificates.submissions).toHaveLength(5);
    });

    it("does not submit another seller's certificate", async () => {
      const r = rig();
      const certificateId = await completeHalal(r);
      await expect(
        r.submit.execute(r.contextOf(r.otherSeller), { certificateId }),
      ).resolves.toEqual({ ok: false, error: { code: 'certificate.not-found' } });
    });

    it('answers a conflict when the record moved under the submit', async () => {
      const r = rig();
      const certificateId = await completeHalal(r);
      r.certificates.failNextWrite = new StaleAggregateError('seller-certification', certificateId);
      await expect(r.submit.execute(r.contextOf(), { certificateId })).resolves.toEqual({
        ok: false,
        error: { code: 'conflict.stale' },
      });
      expect(r.certificates.submissions).toHaveLength(0);
      expect(r.outbox.events).toHaveLength(0);
    });
  });

  describe("answers to the type's requirements (build brief 1.3)", () => {
    const asked = (
      key: string,
      kind: RequirementKind,
      overrides: Partial<TypeRequirement> = {},
    ): TypeRequirement => ({
      key,
      kind,
      required: true,
      locales: { en: { title: key, help: null } },
      choices:
        kind === 'choice'
          ? [
              { key: 'north', labels: { en: 'North' } },
              { key: 'south', labels: { en: 'South' } },
            ]
          : [],
      ...overrides,
    });
    const ALL = [
      asked('hygiene', 'confirmation'),
      asked('site', 'short-text'),
      asked('audited', 'date', { required: false }),
      asked('region', 'choice'),
      asked('licence', 'file'),
    ];
    const ANSWERS = {
      hygiene: true,
      site: 'North kitchen',
      audited: '2026-05-31',
      region: 'south',
    };

    /** Publishes a new revision of the halal type with these requirements; answers its id. */
    function publish(r: Rig, requirements: readonly TypeRequirement[]) {
      const revisionId = r.deps.ids.next<'CertificationTypeRevision'>();
      r.types.addType(market, { ...r.halal, revisionId, requirements });
      return revisionId;
    }

    /** A complete draft of a type that asks {@link ALL}, answered under its published revision. */
    async function answered(r: Rig) {
      const typeRevisionId = publish(r, ALL);
      const certificateId = await completeHalal(r);
      const save = (overrides: Record<string, unknown> = {}) =>
        r.saveDraft.execute(r.contextOf(), {
          certificateId,
          draft: draftOf(r),
          typeRevisionId,
          answers: ANSWERS,
          ...overrides,
        });
      await unwrap(save());
      const file = await unwrap(
        r.upload.execute(r.contextOf(), {
          certificateId,
          data: b64(await png('#112233')),
          requirementKey: 'licence',
        }),
      );
      return { certificateId, typeRevisionId, save, file };
    }

    const readOf = (r: Rig, certificateId: string) =>
      unwrap(r.read.execute(r.contextOf(), { certificateId }));

    it('keeps the answers with the revision seen, the text sealed, and gives them back', async () => {
      const r = rig();
      const { certificateId, typeRevisionId, save, file } = await answered(r);
      const stored = r.certificates.certificates.get(certificateId)!;
      expect(stored.draft.typeRevisionId).toBe(typeRevisionId);
      expect(JSON.stringify(stored.answers)).not.toContain('North kitchen');
      expect(await unwrap(save())).toMatchObject({ typeRevisionId, answers: ANSWERS });
      const read = await readOf(r, certificateId);
      expect(read.requirements).toEqual({
        publishedRevisionId: typeRevisionId,
        seenRevisionId: typeRevisionId,
        changed: false,
        changes: [],
        items: ALL,
        answers: ANSWERS,
      });
      expect(file.requirementKey).toBe('licence');
      expect(read.documents.map((d) => d.requirementKey)).toEqual([null, 'licence']);
    });

    it('replaces every answer with a save, and keeps them when the form sends none', async () => {
      const r = rig();
      const { certificateId, save } = await answered(r);
      const plain = { typeRevisionId: undefined, answers: undefined };
      expect((await unwrap(save(plain))).answers).toEqual(ANSWERS);
      expect((await readOf(r, certificateId)).requirements.answers).toEqual(ANSWERS);
      await unwrap(save({ answers: { site: 'South kitchen' } }));
      expect((await readOf(r, certificateId)).requirements.answers).toEqual({
        site: 'South kitchen',
      });
    });

    it('refuses answers without their revision, a malformed answer and an unknown revision', async () => {
      const r = rig();
      const { certificateId, save } = await answered(r);
      const refused = (path: string, code: string) => ({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path, code }] },
      });
      const { version } = r.certificates.certificates.get(certificateId)!;
      expect(await save({ typeRevisionId: undefined })).toEqual(
        refused('typeRevisionId', 'required'),
      );
      expect(await save({ answers: undefined })).toEqual(refused('answers', 'required'));
      expect(await save({ typeRevisionId: 'x' })).toEqual(refused('typeRevisionId', 'format'));
      expect(await save({ answers: { region: 'west' } })).toEqual(
        refused('answers.region', 'unknown'),
      );
      // A revision of another type, and one that never existed.
      for (const typeRevisionId of [
        r.vegan.revisionId,
        r.deps.ids.next<'CertificationTypeRevision'>(),
      ]) {
        expect(await save({ typeRevisionId })).toEqual(refused('typeRevisionId', 'unknown'));
      }
      expect(r.certificates.certificates.get(certificateId)!.version).toBe(version);
    });

    it('names the required requirements a submit misses, a file one included', async () => {
      const r = rig();
      publish(r, ALL);
      const certificateId = await completeHalal(r);
      expect(await r.submit.execute(r.contextOf(), { certificateId })).toEqual({
        ok: false,
        error: {
          code: 'certificate.incomplete',
          fields: ['hygiene', 'site', 'region', 'licence'].map((key) => ({
            path: `answers.${key}`,
            code: 'required',
          })),
        },
      });
    });

    it("does not count a requirement's file as the certificate's own", async () => {
      const r = rig();
      publish(r, [asked('licence', 'file')]);
      const certificateId = await newHalal(r);
      await unwrap(r.saveDraft.execute(r.contextOf(), { certificateId, draft: draftOf(r) }));
      await unwrap(
        r.upload.execute(r.contextOf(), {
          certificateId,
          data: b64(PDF),
          requirementKey: 'licence',
        }),
      );
      expect(await r.submit.execute(r.contextOf(), { certificateId })).toEqual({
        ok: false,
        error: {
          code: 'certificate.incomplete',
          fields: [{ path: 'documents', code: 'required' }],
        },
      });
    });

    it('freezes the answers and the files with their requirement, hashed as version 2', async () => {
      const r = rig();
      const { certificateId, typeRevisionId } = await answered(r);
      const hash = jest.spyOn(r.deps.cipher, 'hash');
      await unwrap(r.submit.execute(r.contextOf(), { certificateId }));
      const { write } = r.certificates.submissions[0]!;
      expect(write).toMatchObject({ typeRevisionId, contentSchemaVersion: 2 });
      expect(write.documents.map((d) => d.requirementKey)).toEqual([null, 'licence']);
      expect(write.answers.map((a) => a.key)).toEqual(['hygiene', 'site', 'audited', 'region']);
      const text = write.answers.find((a) => a.key === 'site')!;
      if (text.kind !== 'short-text') throw new Error('the site is a text');
      // Sealed again for the submission: a copy of the draft's ciphertext would not open.
      expect(
        await r.deps.cipher.open(market, r.sellerId, 'submission-answer-text', text.textCiphertext),
      ).toEqual({ ok: true, value: 'North kitchen' });
      const hashed = JSON.parse(hash.mock.calls[0]![2]) as {
        schemaVersion: number;
        answers: { key: string; value: unknown }[];
        documents: { requirementKey: string | null }[];
      };
      expect(hashed.schemaVersion).toBe(2);
      expect(Object.fromEntries(hashed.answers.map((a) => [a.key, a.value]))).toEqual(ANSWERS);
      expect(hashed.documents.map((d) => d.requirementKey)).toEqual([null, 'licence']);
      // R18: no answer, no text and no file of one in the event.
      expect(JSON.stringify(r.outbox.events)).not.toMatch(/North kitchen|answers|licence/);
    });

    it('refuses a submit after a new revision until the draft is saved with it (R8)', async () => {
      const r = rig();
      const { certificateId, typeRevisionId, save } = await answered(r);
      const next = publish(r, [
        ...ALL.filter((q) => q.key !== 'region'),
        asked('storage', 'short-text'),
      ]);
      const submit = () => r.submit.execute(r.contextOf(), { certificateId });
      const refused = { ok: false, error: { code: 'certificate.requirements-changed' } };
      expect(await submit()).toEqual(refused);
      const kept = Object.fromEntries(Object.entries(ANSWERS).filter(([key]) => key !== 'region'));
      expect((await readOf(r, certificateId)).requirements).toMatchObject({
        publishedRevisionId: next,
        seenRevisionId: typeRevisionId,
        changed: true,
        changes: [
          { key: 'storage', change: 'added' },
          { key: 'region', change: 'removed' },
        ],
        answers: kept,
      });
      // A form still on the older revision saves the work, and the submit stays refused.
      await unwrap(save());
      expect(await submit()).toEqual(refused);
      await unwrap(save({ typeRevisionId: next, answers: { ...kept, storage: 'Cold room' } }));
      expect((await readOf(r, certificateId)).requirements).toMatchObject({
        seenRevisionId: next,
        changed: false,
        changes: [],
      });
      await unwrap(submit());
      expect(r.certificates.submissions[0]!.write.typeRevisionId).toBe(next);
    });

    it('refuses a submit when a revision is published between its read and its write', async () => {
      const r = rig();
      const { certificateId } = await answered(r);
      const zonesOfSeller = r.deps.zones.zonesOf.bind(r.deps.zones);
      jest.spyOn(r.deps.zones, 'zonesOf').mockImplementation((context, sellers) => {
        publish(r, ALL);
        return zonesOfSeller(context, sellers);
      });
      expect(await r.submit.execute(r.contextOf(), { certificateId })).toEqual({
        ok: false,
        error: { code: 'certificate.requirements-changed' },
      });
      expect(r.certificates.submissions).toHaveLength(0);
    });

    it('takes a draft older than the requirements, only while the type asks none', async () => {
      const r = rig();
      publish(r, []);
      const certificateId = await completeHalal(r);
      const row = r.certificates.certificates.get(certificateId)!;
      const older = () => {
        row.draft = { ...row.draft, typeRevisionId: null };
      };
      older();
      publish(r, ALL);
      expect(await r.submit.execute(r.contextOf(), { certificateId })).toEqual({
        ok: false,
        error: { code: 'certificate.requirements-changed' },
      });
      expect((await readOf(r, certificateId)).requirements).toMatchObject({
        seenRevisionId: null,
        changed: true,
        changes: ALL.map(({ key }) => ({ key, change: 'added' })),
      });
      // A form that knows no requirements cannot say it has seen them.
      await unwrap(r.saveDraft.execute(r.contextOf(), { certificateId, draft: draftOf(r) }));
      expect(row.draft.typeRevisionId).toBeNull();

      const none = publish(r, []);
      expect((await readOf(r, certificateId)).requirements.changed).toBe(false);
      await unwrap(r.saveDraft.execute(r.contextOf(), { certificateId, draft: draftOf(r) }));
      expect(row.draft.typeRevisionId).toBe(none);
      older();
      await unwrap(r.submit.execute(r.contextOf(), { certificateId }));
    });

    it('asks to take off a file whose requirement is gone, and drops none in silence', async () => {
      const r = rig();
      const { certificateId, save, file } = await answered(r);
      const next = publish(r, [asked('site', 'short-text')]);
      await unwrap(save({ typeRevisionId: next, answers: { site: 'North kitchen' } }));
      expect(await r.submit.execute(r.contextOf(), { certificateId })).toEqual({
        ok: false,
        error: {
          code: 'certificate.incomplete',
          fields: [{ path: 'answers.licence', code: 'not-asked' }],
        },
      });
      await unwrap(r.remove.execute(r.contextOf(), { certificateId, documentId: file.documentId }));
      await unwrap(r.submit.execute(r.contextOf(), { certificateId }));
    });

    it('takes 3 files on a requirement and only on a file one', async () => {
      const r = rig();
      const { certificateId } = await answered(r);
      const upload = (requirementKey: unknown) =>
        r.upload.execute(r.contextOf(), { certificateId, data: b64(PDF), requirementKey });
      await unwrap(upload('licence'));
      await unwrap(upload('licence'));
      const held = r.vault.objects.size;
      expect(await upload('licence')).toEqual({
        ok: false,
        error: { code: 'document.requirement-limit-reached' },
      });
      for (const [key, code] of [
        ['site', 'unknown'],
        ['other', 'unknown'],
        ['Not A Key', 'format'],
        [4, 'format'],
      ]) {
        expect(await upload(key)).toEqual({
          ok: false,
          error: { code: 'validation.failed', fields: [{ path: 'requirementKey', code }] },
        });
      }
      expect(r.vault.objects.size).toBe(held);
      // The certificate's own files still have room.
      await unwrap(upload(null));
    });

    it('counts a requirement file in the 10 of a certificate', async () => {
      const r = rig();
      const { certificateId } = await answered(r);
      for (let i = 2; i < 10; i += 1) {
        await unwrap(r.upload.execute(r.contextOf(), { certificateId, data: b64(PDF) }));
      }
      expect(
        await r.upload.execute(r.contextOf(), {
          certificateId,
          data: b64(PDF),
          requirementKey: 'licence',
        }),
      ).toEqual({ ok: false, error: { code: 'document.limit-reached' } });
    });

    it('withdraws a pending submission by a changed answer, never by the same ones', async () => {
      const r = rig();
      const { certificateId, save } = await answered(r);
      await unwrap(r.submit.execute(r.contextOf(), { certificateId }));
      const { version } = r.certificates.certificates.get(certificateId)!;
      expect(await unwrap(save())).toMatchObject({ withdrawnSubmissionId: null, answers: ANSWERS });
      // A newer revision with the same answers is no edit: the submission keeps its own.
      const next = publish(r, ALL);
      await unwrap(save({ typeRevisionId: next }));
      expect(r.certificates.certificates.get(certificateId)!.version).toBe(version);

      const changed = { answers: { ...ANSWERS, region: 'north' } };
      expect(await save(changed)).toEqual({
        ok: false,
        error: { code: 'certificate.edit-withdraws-submission' },
      });
      const { submissionId } = r.certificates.submissions[0]!.write;
      expect(await unwrap(save({ ...changed, withdrawPending: true }))).toMatchObject({
        withdrawnSubmissionId: submissionId,
        answers: changed.answers,
      });
      expect((await readOf(r, certificateId)).requirements.answers).toEqual(changed.answers);
    });

    it('leaves a pending submission alone when a save sends no answers and the type asks none now', async () => {
      const r = rig();
      const { certificateId } = await answered(r);
      await unwrap(r.submit.execute(r.contextOf(), { certificateId }));
      const { version } = r.certificates.certificates.get(certificateId)!;
      publish(r, []);
      expect(
        await unwrap(r.saveDraft.execute(r.contextOf(), { certificateId, draft: draftOf(r) })),
      ).toMatchObject({ withdrawnSubmissionId: null, answers: ANSWERS });
      expect(r.certificates.certificates.get(certificateId)!.version).toBe(version);
    });

    it("keeps another seller's answers out of reach, and none open once the key is gone", async () => {
      const r = rig();
      const { certificateId, typeRevisionId, save } = await answered(r);
      const other = r.contextOf(r.otherSeller);
      const missing = { ok: false, error: { code: 'certificate.not-found' } };
      expect(await r.read.execute(other, { certificateId })).toEqual(missing);
      expect(
        await r.saveDraft.execute(other, {
          certificateId,
          draft: draftOf(r),
          typeRevisionId,
          answers: {},
        }),
      ).toEqual(missing);
      (r.deps.cipher as FakeCipher).destroyed.add(r.sellerId);
      const denied = { ok: false, error: { code: 'access.denied' } };
      expect(await save()).toEqual(denied);
      expect(await r.read.execute(r.contextOf(), { certificateId })).toEqual(denied);
    });
  });

  describe('withdraw', () => {
    it('takes a first submission back to draft with history and the event', async () => {
      const r = rig();
      const certificateId = await completeHalal(r);
      await unwrap(r.submit.execute(r.contextOf(), { certificateId }));
      const summary = await unwrap(r.withdraw.execute(r.contextOf(), { certificateId }));
      expect(summary).toMatchObject({ recordStatus: 'draft', editable: true, withdrawable: false });
      expect(r.certificates.submissions[0]!.withdrawn).toMatchObject({ cause: 'cancelled' });
      expect(r.certificates.history.at(-1)).toMatchObject({
        fromStatus: 'in-review',
        toStatus: 'draft',
        reasonCode: 'cancelled',
      });
      expect(r.outbox.events.at(-1)).toMatchObject({
        type: 'certification.seller-certification-withdrawn.v1',
        payload: { cause: 'cancelled', sellerId: r.sellerId },
      });
    });

    it('refuses when nothing is pending', async () => {
      const r = rig();
      const certificateId = await newHalal(r);
      await expect(r.withdraw.execute(r.contextOf(), { certificateId })).resolves.toEqual({
        ok: false,
        error: { code: 'certificate.no-pending-submission' },
      });
    });

    it('keeps a renewal of an approved certificate approved and takes only the renewal back', async () => {
      const r = rig();
      const certificateId = await completeHalal(r);
      await unwrap(r.submit.execute(r.contextOf(), { certificateId }));
      // The review package approves it; here the record is moved by hand.
      const root = r.certificates.certificates.get(certificateId)!;
      root.status = 'approved';
      root.approvedSubmissionId = root.pendingSubmissionId;
      root.pendingSubmissionId = null;
      root.pendingKind = null;
      root.approvedBoundaryAt = T0.add({ hours: 24 * 200 });
      await unwrap(
        r.saveDraft.execute(r.contextOf(), {
          certificateId,
          draft: draftOf(r, { expiryDate: '2028-12-31' }),
        }),
      );
      const renewal = await unwrap(r.submit.execute(r.contextOf(), { certificateId }));
      expect(renewal.kind).toBe('renewal');
      expect(root.status).toBe('approved');
      expect(root.pendingSubmissionId).not.toBeNull();
      const back = await unwrap(r.withdraw.execute(r.contextOf(), { certificateId }));
      expect(back).toMatchObject({ recordStatus: 'approved', status: 'approved' });
      expect(root.approvedSubmissionId).not.toBeNull();
    });
  });

  describe('withdraw by edit, resubmission and renewal (slice 8, AC 14, AC 15)', () => {
    /** Plays the reviewer's approval of the pending submission (slice 7 writes it for real). */
    function approveByHand(r: Rig, certificateId: string, boundary = T0.add({ hours: 24 * 200 })) {
      const root = r.certificates.certificates.get(certificateId)!;
      r.certificates.decisions.set(root.pendingSubmissionId!, 'approved');
      root.status = 'approved';
      root.approvedSubmissionId = root.pendingSubmissionId;
      root.pendingSubmissionId = null;
      root.pendingKind = null;
      root.approvedBoundaryAt = boundary;
      root.version += 1;
      return root;
    }
    /** Plays the reviewer's "changes needed" on the pending submission. */
    function sendBackByHand(r: Rig, certificateId: string) {
      const root = r.certificates.certificates.get(certificateId)!;
      r.certificates.decisions.set(root.pendingSubmissionId!, 'changes-requested');
      if (root.approvedSubmissionId === null) root.status = 'changes-needed';
      root.pendingSubmissionId = null;
      root.pendingKind = null;
      root.version += 1;
      return root;
    }
    async function pendingFirst(r: Rig) {
      const certificateId = await completeHalal(r);
      await unwrap(r.submit.execute(r.contextOf(), { certificateId }));
      return certificateId;
    }
    async function pendingRenewal(r: Rig) {
      const certificateId = await pendingFirst(r);
      approveByHand(r, certificateId);
      await unwrap(
        r.saveDraft.execute(r.contextOf(), {
          certificateId,
          draft: draftOf(r, { expiryDate: '2029-12-31' }),
        }),
      );
      const renewal = await unwrap(r.submit.execute(r.contextOf(), { certificateId }));
      expect(renewal.kind).toBe('renewal');
      return { certificateId, renewalId: renewal.submissionId };
    }
    const withdrawnEvents = (r: Rig) =>
      r.outbox.events.filter((e) => e.type === 'certification.seller-certification-withdrawn.v1');

    it('writes nothing for an unchanged save while a submission is pending', async () => {
      const r = rig();
      const certificateId = await pendingFirst(r);
      const root = r.certificates.certificates.get(certificateId)!;
      const version = root.version;
      const saved = await unwrap(
        r.saveDraft.execute(r.contextOf(), { certificateId, draft: draftOf(r) }),
      );
      expect(saved).toMatchObject({
        withdrawnSubmissionId: null,
        certificate: { status: 'awaiting-review', withdrawable: true },
      });
      expect(root.version).toBe(version);
      expect(root.pendingSubmissionId).not.toBeNull();
      expect(withdrawnEvents(r)).toHaveLength(0);
    });

    it('refuses a change to a pending submission until the seller confirms, writing nothing', async () => {
      const r = rig();
      const certificateId = await pendingFirst(r);
      const root = r.certificates.certificates.get(certificateId)!;
      const version = root.version;
      await expect(
        r.saveDraft.execute(r.contextOf(), {
          certificateId,
          draft: draftOf(r, { certificateNumber: 'HC-2026-002' }),
        }),
      ).resolves.toEqual({ ok: false, error: { code: 'certificate.edit-withdraws-submission' } });
      expect(root.version).toBe(version);
      expect(root.pendingSubmissionId).not.toBeNull();
      expect(r.certificates.submissions[0]!.withdrawn).toBeNull();
      await expect(
        r.saveDraft.execute(r.contextOf(), {
          certificateId,
          draft: draftOf(r, { certificateNumber: 'HC-2026-002' }),
          withdrawPending: 'yes',
        }),
      ).resolves.toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'withdrawPending', code: 'type' }] },
      });
    });

    it('withdraws a first submission by edit: draft, history, event, one version step', async () => {
      const r = rig();
      const certificateId = await pendingFirst(r);
      const root = r.certificates.certificates.get(certificateId)!;
      const version = root.version;
      const pendingId = root.pendingSubmissionId!;
      const saved = await unwrap(
        r.saveDraft.execute(r.contextOf(), {
          certificateId,
          draft: draftOf(r, { certificateNumber: 'HC-2026-002' }),
          withdrawPending: true,
        }),
      );
      expect(saved).toMatchObject({
        withdrawnSubmissionId: pendingId,
        certificate: {
          recordStatus: 'draft',
          status: 'draft',
          editable: true,
          withdrawable: false,
        },
        draft: { certificateNumber: 'HC-2026-002' },
      });
      expect(root.version).toBe(version + 1);
      expect(root.pendingSubmissionId).toBeNull();
      expect(r.certificates.submissions[0]!.withdrawn).toMatchObject({ cause: 'edited' });
      expect(r.certificates.history.at(-1)).toMatchObject({
        fromStatus: 'in-review',
        toStatus: 'draft',
        reasonCode: 'edited',
      });
      expect(withdrawnEvents(r)).toHaveLength(1);
      expect(withdrawnEvents(r)[0]).toMatchObject({
        aggregateVersion: version + 1,
        payload: { cause: 'edited', submissionId: pendingId },
      });
      const read = await unwrap(r.read.execute(r.contextOf(), { certificateId }));
      expect(read.draft.certificateNumber).toBe('HC-2026-002');
    });

    it('withdraws only the renewal by edit: the approved certificate stays as it was', async () => {
      const r = rig();
      const { certificateId, renewalId } = await pendingRenewal(r);
      const root = r.certificates.certificates.get(certificateId)!;
      const approvedId = root.approvedSubmissionId;
      const boundary = root.approvedBoundaryAt;
      const listed = await unwrap(r.list.execute(r.contextOf(), {}));
      expect(listed.certificates[0]!.status).toBe('approved-renewal-pending');
      const saved = await unwrap(
        r.saveDraft.execute(r.contextOf(), {
          certificateId,
          draft: draftOf(r, { expiryDate: '2030-06-30' }),
          withdrawPending: true,
        }),
      );
      expect(saved.withdrawnSubmissionId).toBe(renewalId);
      expect(saved.certificate).toMatchObject({ recordStatus: 'approved', status: 'approved' });
      expect(root.approvedSubmissionId).toBe(approvedId);
      expect(root.approvedBoundaryAt).toEqual(boundary);
      expect(r.certificates.history.at(-1)).toMatchObject({
        fromStatus: 'approved',
        toStatus: 'approved',
        reasonCode: 'edited',
      });
    });

    it('treats adding or removing a file of a pending submission as an edit', async () => {
      const r = rig();
      const certificateId = await pendingFirst(r);
      const objects = r.vault.objects.size;
      await expect(
        r.upload.execute(r.contextOf(), { certificateId, data: b64(await png('#00ff00')) }),
      ).resolves.toEqual({ ok: false, error: { code: 'certificate.edit-withdraws-submission' } });
      // Refused before the file is read or stored.
      expect(r.vault.objects.size).toBe(objects);
      const added = await unwrap(
        r.upload.execute(r.contextOf(), {
          certificateId,
          data: b64(await png('#00ff00')),
          withdrawPending: true,
        }),
      );
      expect(added.withdrawnSubmissionId).not.toBeNull();
      expect(r.certificates.certificates.get(certificateId)!.status).toBe('draft');
      expect(withdrawnEvents(r)).toHaveLength(1);

      await unwrap(r.submit.execute(r.contextOf(), { certificateId }));
      const [first] = await r.certificates.listDocuments(market, certificateId as never);
      await expect(
        r.remove.execute(r.contextOf(), { certificateId, documentId: first!.id }),
      ).resolves.toEqual({ ok: false, error: { code: 'certificate.edit-withdraws-submission' } });
      const removed = await unwrap(
        r.remove.execute(r.contextOf(), {
          certificateId,
          documentId: first!.id,
          withdrawPending: true,
        }),
      );
      expect(removed).toMatchObject({ removed: true });
      expect(removed.withdrawnSubmissionId).not.toBeNull();
      expect(withdrawnEvents(r)).toHaveLength(2);
      // The submitted file only left the draft; the submissions keep it.
      expect(r.certificates.documents.has(first!.id)).toBe(true);
    });

    it('refuses withdraw by edit in an acting-as session and on a stale record', async () => {
      const r = rig();
      const certificateId = await pendingFirst(r);
      const edit = { certificateId, draft: draftOf(r, { certificateNumber: 'X-1' }) };
      await expect(
        r.saveDraft.execute(actingAs(r.contextOf()), { ...edit, withdrawPending: true }),
      ).resolves.toEqual({ ok: false, error: { code: 'access.denied' } });
      r.certificates.failNextWrite = new StaleAggregateError('seller-certification', certificateId);
      await expect(
        r.saveDraft.execute(r.contextOf(), { ...edit, withdrawPending: true }),
      ).resolves.toEqual({ ok: false, error: { code: 'conflict.stale' } });
      expect(r.certificates.certificates.get(certificateId)!.pendingSubmissionId).not.toBeNull();
      expect(withdrawnEvents(r)).toHaveLength(0);
    });

    it('spends no upload attempt on an upload refused for want of confirmation (L3)', async () => {
      const r = rig();
      const certificateId = await pendingFirst(r);
      const spent = new Map(r.counters.counts);
      await expect(
        r.upload.execute(r.contextOf(), { certificateId, data: b64(PDF) }),
      ).resolves.toEqual({ ok: false, error: { code: 'certificate.edit-withdraws-submission' } });
      expect(r.counters.counts).toEqual(spent);
      // A confirmed upload does spend one.
      await unwrap(
        r.upload.execute(r.contextOf(), { certificateId, data: b64(PDF), withdrawPending: true }),
      );
      expect([...r.counters.counts.values()].reduce((a, b) => a + b, 0)).toBeGreaterThan(
        [...spent.values()].reduce((a, b) => a + b, 0),
      );
    });

    it('refuses an acting-as session on upload and remove, withdrawing nothing (I3)', async () => {
      const r = rig();
      const certificateId = await pendingFirst(r);
      const [first] = await r.certificates.listDocuments(market, certificateId as never);
      await expect(
        r.upload.execute(actingAs(r.contextOf()), {
          certificateId,
          data: b64(PDF),
          withdrawPending: true,
        }),
      ).resolves.toEqual({ ok: false, error: { code: 'access.denied' } });
      await expect(
        r.remove.execute(actingAs(r.contextOf()), {
          certificateId,
          documentId: first!.id,
          withdrawPending: true,
        }),
      ).resolves.toEqual({ ok: false, error: { code: 'access.denied' } });
      expect(r.certificates.certificates.get(certificateId)!.pendingSubmissionId).not.toBeNull();
      expect(r.certificates.submissions[0]!.withdrawn).toBeNull();
      expect(withdrawnEvents(r)).toHaveLength(0);
      expect(r.certificates.documents.has(first!.id)).toBe(true);
    });

    it('resubmits after changes were requested, as a resubmission of the same record', async () => {
      const r = rig();
      const certificateId = await pendingFirst(r);
      sendBackByHand(r, certificateId);
      const read = await unwrap(r.read.execute(r.contextOf(), { certificateId }));
      expect(read.certificate).toMatchObject({ status: 'changes-needed', editable: true });
      // The earlier answers are kept in the draft (the correction form is prefilled).
      expect(read.draft.certificateNumber).toBe('HC-2026-001');
      await unwrap(
        r.saveDraft.execute(r.contextOf(), {
          certificateId,
          draft: draftOf(r, { certificateNumber: 'HC-2026-001A' }),
        }),
      );
      const again = await unwrap(r.submit.execute(r.contextOf(), { certificateId }));
      expect(again.kind).toBe('resubmission');
      const root = r.certificates.certificates.get(certificateId)!;
      expect(root).toMatchObject({ status: 'in-review', pendingSubmissionId: again.submissionId });
      expect(r.certificates.submissions.map((s) => s.write.submissionNo)).toEqual([1, 2]);
      expect(r.outbox.events.at(-1)).toMatchObject({
        type: 'certification.seller-certification-submitted.v1',
        payload: { kind: 'resubmission' },
      });
    });

    it('shows a renewal sent back as approved-renewal-changes-needed until it is sent again', async () => {
      const r = rig();
      const { certificateId } = await pendingRenewal(r);
      const root = sendBackByHand(r, certificateId);
      expect(root.status).toBe('approved');
      const read = await unwrap(r.read.execute(r.contextOf(), { certificateId }));
      expect(read.certificate).toMatchObject({
        status: 'approved-renewal-changes-needed',
        recordStatus: 'approved',
        submitBy: root.approvedBoundaryAt!.toString(),
        editable: true,
      });
      await unwrap(
        r.saveDraft.execute(r.contextOf(), {
          certificateId,
          draft: draftOf(r, { expiryDate: '2029-11-30' }),
        }),
      );
      const correction = await unwrap(r.submit.execute(r.contextOf(), { certificateId }));
      expect(correction.kind).toBe('renewal');
      const after = await unwrap(r.read.execute(r.contextOf(), { certificateId }));
      expect(after.certificate.status).toBe('approved-renewal-pending');
      // A cancelled renewal leaves the plain approved status.
      await unwrap(r.withdraw.execute(r.contextOf(), { certificateId }));
      const cancelled = await unwrap(r.read.execute(r.contextOf(), { certificateId }));
      expect(cancelled.certificate.status).toBe('approved');
    });

    it('renews an expired record, but never with a certificate that is itself expired', async () => {
      const r = rig();
      const certificateId = await pendingFirst(r);
      const root = approveByHand(r, certificateId, T0.subtract({ hours: 1 }));
      root.status = 'expired';
      await unwrap(
        r.saveDraft.execute(r.contextOf(), {
          certificateId,
          draft: draftOf(r, { expiryDate: '2026-10-15' }),
        }),
      );
      await expect(r.submit.execute(r.contextOf(), { certificateId })).resolves.toEqual({
        ok: false,
        error: { code: 'certificate.expired' },
      });
      await unwrap(
        r.saveDraft.execute(r.contextOf(), {
          certificateId,
          draft: draftOf(r, { expiryDate: '2028-10-15' }),
        }),
      );
      const renewal = await unwrap(r.submit.execute(r.contextOf(), { certificateId }));
      expect(renewal.kind).toBe('renewal');
      expect(root.status).toBe('expired');
      const read = await unwrap(r.read.execute(r.contextOf(), { certificateId }));
      expect(read.certificate.status).toBe('expired-renewal-pending');
    });

    it('keeps one open submission per certificate and never renews a revoked or declined one', async () => {
      const r = rig();
      const { certificateId } = await pendingRenewal(r);
      await expect(r.submit.execute(r.contextOf(), { certificateId })).resolves.toEqual({
        ok: false,
        error: { code: 'certificate.has-pending-submission' },
      });
      const root = r.certificates.certificates.get(certificateId)!;
      for (const status of ['revoked', 'declined'] as const) {
        root.status = status;
        root.pendingSubmissionId = null;
        root.pendingKind = null;
        await expect(
          r.saveDraft.execute(r.contextOf(), {
            certificateId,
            draft: draftOf(r, { expiryDate: '2030-01-01' }),
            withdrawPending: true,
          }),
        ).resolves.toEqual({ ok: false, error: { code: 'certificate.not-editable' } });
        await expect(r.submit.execute(r.contextOf(), { certificateId })).resolves.toEqual({
          ok: false,
          error: { code: 'certificate.not-submittable' },
        });
      }
    });
  });

  describe('delete draft', () => {
    it('deletes a draft that was never submitted, with its files and objects', async () => {
      const r = rig();
      const certificateId = await completeHalal(r);
      await unwrap(r.deleteDraft.execute(r.contextOf(), { certificateId }));
      expect(r.certificates.certificates.size).toBe(0);
      expect(r.certificates.documents.size).toBe(0);
      expect(r.vault.objects.size).toBe(0);
      expect(r.certificates.quotas.get(r.sellerId)).toBe(0);
    });

    it('refuses once a submission exists', async () => {
      const r = rig();
      const certificateId = await completeHalal(r);
      await unwrap(r.submit.execute(r.contextOf(), { certificateId }));
      await unwrap(r.withdraw.execute(r.contextOf(), { certificateId }));
      await expect(r.deleteDraft.execute(r.contextOf(), { certificateId })).resolves.toEqual({
        ok: false,
        error: { code: 'certificate.has-submissions' },
      });
      expect(r.certificates.certificates.size).toBe(1);
    });
  });

  describe('reads', () => {
    it("lists the seller's own certificates newest first, page by page", async () => {
      const r = rig();
      await newHalal(r);
      r.clock.advance(Temporal.Duration.from({ minutes: 1 }));
      const second = await unwrap(r.create.execute(r.contextOf(), { typeCode: 'vegan' }));
      await unwrap(r.create.execute(r.contextOf(r.otherSeller), { typeCode: 'vegan' }));
      const firstPage = await unwrap(r.list.execute(r.contextOf(), { limit: 1 }));
      expect(firstPage.certificates.map((c) => c.certificateId)).toEqual([second.certificateId]);
      expect(firstPage.nextAfterId).toBe(second.certificateId);
      const secondPage = await unwrap(
        r.list.execute(r.contextOf(), { limit: 1, afterId: firstPage.nextAfterId }),
      );
      expect(secondPage.certificates.map((c) => c.typeCode)).toEqual(['halal']);
      expect(secondPage.nextAfterId).toBeNull();
    });

    it('reads a certificate with its draft in clear and its files', async () => {
      const r = rig();
      const certificateId = await completeHalal(r);
      const read = await unwrap(r.read.execute(r.contextOf(), { certificateId }));
      expect(read.certificate).toMatchObject({ certificateId, typeCode: 'halal', status: 'draft' });
      expect(read.draft).toMatchObject({ certificateNumber: 'HC-2026-001' });
      expect(read.documents).toHaveLength(1);
      expect(JSON.stringify(read)).not.toContain('objectKey');
      expect(JSON.stringify(read)).not.toContain('cleanSha256');
      await expect(r.read.execute(r.contextOf(r.otherSeller), { certificateId })).resolves.toEqual({
        ok: false,
        error: { code: 'certificate.not-found' },
      });
    });

    it('lists the active types with their form settings and active issuers', async () => {
      const r = rig();
      const { types } = await unwrap(r.options.execute(r.contextOf(), {}));
      expect(types.map((t) => t.code).sort()).toEqual(['halal', 'vegan']);
      const halal = types.find((t) => t.code === 'halal')!;
      expect(halal).toMatchObject({
        verificationMode: 'THIRD_PARTY_DOCUMENT',
        requiresIssuerRegistry: true,
        requiresDocument: true,
        requiresExpiry: true,
        issuers: [{ issuerId: r.activeIssuer.id, displayName: 'Halal Authority' }],
        guides: { en: 'Ask your body first.' },
        requirements: [expect.objectContaining({ key: 'site', kind: 'short-text' })],
      });
      expect(halal.revisionId).toBe(r.halal.revisionId);
      expect(types.find((t) => t.code === 'vegan')!.issuers).toEqual([]);
    });

    it('refuses a customer and an admin on every read', async () => {
      const r = rig();
      const certificateId = await newHalal(r);
      for (const context of [r.contextOf(null, 'customer'), r.contextOf(null, 'admin')]) {
        expect((await r.list.execute(context, {})).ok).toBe(false);
        expect((await r.read.execute(context, { certificateId })).ok).toBe(false);
        expect((await r.options.execute(context, {})).ok).toBe(false);
      }
    });
  });

  describe('limits of the type (build brief 1.1b)', () => {
    const FOOD = '01990000-0000-7000-8000-00000000b001' as Id<'BusinessActivity'>;
    const TOOLS = '01990000-0000-7000-8000-00000000b002' as Id<'BusinessActivity'>;
    /** T0 is 16 October 2026 in Brisbane. */
    const submitWith = async (r: Rig, dates: { issueDate?: string | null; expiryDate: string }) => {
      const certificateId = await newHalal(r);
      await unwrap(r.saveDraft.execute(r.contextOf(), { certificateId, draft: draftOf(r, dates) }));
      await unwrap(r.upload.execute(r.contextOf(), { certificateId, data: b64(PDF) }));
      return {
        certificateId,
        result: await r.submit.execute(r.contextOf(), { certificateId }),
      };
    };

    it('refuses a validity longer than the type allows, and takes the longest one', async () => {
      const limits = { maxValidityMonths: 12 };
      const over = rig({ limits });
      const dates = { issueDate: '2026-01-01', expiryDate: '2027-01-02' };
      expect((await submitWith(over, dates)).result).toEqual({
        ok: false,
        error: { code: 'certificate.validity-too-long', max: 12 },
      });
      expect(over.certificates.submissions).toEqual([]);
      const exact = await submitWith(rig({ limits }), { ...dates, expiryDate: '2027-01-01' });
      expect(exact.result.ok).toBe(true);
    });

    it('needs the issue date when the type limits the validity', async () => {
      const dates = { issueDate: null, expiryDate: '2027-01-01' };
      expect((await submitWith(rig({ limits: { maxValidityMonths: 12 } }), dates)).result).toEqual({
        ok: false,
        error: {
          code: 'certificate.incomplete',
          fields: [{ path: 'issueDate', code: 'required' }],
        },
      });
      expect((await submitWith(rig(), dates)).result.ok).toBe(true);
    });

    it('refuses a certificate with fewer days left than the type asks', async () => {
      const limits = { minDaysLeft: 30 };
      expect((await submitWith(rig({ limits }), { expiryDate: '2026-11-14' })).result).toEqual({
        ok: false,
        error: { code: 'certificate.too-few-days-left', min: 30 },
      });
      expect((await submitWith(rig({ limits }), { expiryDate: '2026-11-15' })).result.ok).toBe(
        true,
      );
    });

    it('uses the stricter day when the store and its address are on different days', async () => {
      const limits = { maxValidityMonths: 12, minDaysLeft: 30 };
      // The day is 16 October in Brisbane and still 15 October in Honolulu.
      for (const [zone, addressZone] of [
        ['Australia/Brisbane', 'Pacific/Honolulu'],
        ['Pacific/Honolulu', 'Australia/Brisbane'],
      ] as const) {
        const code = async (expiryDate: string) => {
          const dates = { issueDate: '2026-10-16', expiryDate };
          const { result } = await submitWith(rig({ limits, zone, addressZone }), dates);
          return result.ok ? 'sent' : result.error.code;
        };
        // 30 days from the later day, 12 months from the earlier one.
        expect(await code('2026-11-14')).toBe('certificate.too-few-days-left');
        expect(await code('2026-11-15')).toBe('sent');
        expect(await code('2027-10-15')).toBe('sent');
        expect(await code('2027-10-16')).toBe('certificate.validity-too-long');
      }
    });

    it('counts the validity of a self-declaration, which has no issue date, from today', async () => {
      const send = async (expiryDate: string) => {
        const r = rig({ veganLimits: { maxValidityMonths: 12 } });
        const { certificateId } = await unwrap(
          r.create.execute(r.contextOf(), { typeCode: 'vegan' }),
        );
        const draft = draftOf(r, {
          issuerId: null,
          issueDate: null,
          selfDeclared: true,
          expiryDate,
        });
        await unwrap(r.saveDraft.execute(r.contextOf(), { certificateId, draft }));
        return r.submit.execute(r.contextOf(), { certificateId });
      };
      expect((await send('2027-10-16')).ok).toBe(true);
      expect(await send('2027-10-17')).toEqual({
        ok: false,
        error: { code: 'certificate.validity-too-long', max: 12 },
      });
    });

    it('takes a first application only from a seller of an eligible activity', async () => {
      const r = rig({ limits: { eligibleActivityIds: [FOOD] } });
      const dates = { expiryDate: '2027-12-31' };
      r.activities.held.set(r.sellerId, [TOOLS]);
      const { certificateId, result } = await submitWith(r, dates);
      expect(result).toEqual({
        ok: false,
        error: { code: 'certificate.activity-not-eligible' },
      });
      // Not readable is a refusal, never a pass.
      r.activities.held.set(r.sellerId, null);
      expect(await r.submit.execute(r.contextOf(), { certificateId })).toEqual({
        ok: false,
        error: { code: 'access.unavailable' },
      });
      expect(r.certificates.submissions).toEqual([]);
      r.activities.held.set(r.sellerId, [TOOLS, FOOD]);
      await unwrap(r.submit.execute(r.contextOf(), { certificateId }));
    });

    it('does not read the activities of a seller for a type open to every seller', async () => {
      const r = rig();
      expect((await submitWith(r, { expiryDate: '2027-12-31' })).result.ok).toBe(true);
      expect(r.activities.calls).toBe(0);
    });

    it('renews an approved certificate whatever the seller does now, within the date limits', async () => {
      const r = rig({ limits: { eligibleActivityIds: [FOOD], minDaysLeft: 30 } });
      r.activities.held.set(r.sellerId, [FOOD]);
      const { certificateId } = await submitWith(r, { expiryDate: '2027-12-31' });
      const root = r.certificates.certificates.get(certificateId)!;
      r.certificates.decisions.set(root.pendingSubmissionId!, 'approved');
      root.status = 'approved';
      root.approvedSubmissionId = root.pendingSubmissionId;
      root.pendingSubmissionId = null;
      root.pendingKind = null;
      r.activities.held.set(r.sellerId, [TOOLS]);
      const renew = async (expiryDate: string) => {
        await unwrap(
          r.saveDraft.execute(r.contextOf(), { certificateId, draft: draftOf(r, { expiryDate }) }),
        );
        return r.submit.execute(r.contextOf(), { certificateId });
      };
      expect(await renew('2026-11-01')).toMatchObject({
        error: { code: 'certificate.too-few-days-left' },
      });
      expect(await unwrap(renew('2028-12-31'))).toMatchObject({ kind: 'renewal' });
    });

    it('tells the seller the limits, the reminders and whether they can apply', async () => {
      const r = rig({
        limits: {
          eligibleActivityIds: [FOOD],
          maxValidityMonths: 12,
          minDaysLeft: 30,
          reminderDays: [60, 7],
        },
      });
      const halal = async () => {
        const { types } = await unwrap(r.options.execute(r.contextOf(), {}));
        return types.find((t) => t.code === 'halal')!;
      };
      r.activities.held.set(r.sellerId, [FOOD]);
      expect(await halal()).toMatchObject({
        maxValidityMonths: 12,
        minDaysLeft: 30,
        reminderDays: [60, 7],
        eligibleActivityIds: [FOOD],
        eligibility: 'eligible',
      });
      r.activities.held.set(r.sellerId, [TOOLS]);
      expect((await halal()).eligibility).toBe('not-eligible');
      r.activities.held.set(r.sellerId, null);
      expect((await halal()).eligibility).toBe('unknown');

      const plain = rig();
      const { types } = await unwrap(plain.options.execute(plain.contextOf(), {}));
      const thresholds = new MarketConfigExpiryPolicy(markets).policyFor(market);
      expect(types.find((t) => t.code === 'halal')).toMatchObject({
        maxValidityMonths: null,
        minDaysLeft: null,
        reminderDays: [...thresholds.warningThresholdsDays].sort((a, b) => b - a),
        eligibleActivityIds: [],
        eligibility: 'eligible',
      });
      // No expiry date, so nothing to be reminded of.
      expect(types.find((t) => t.code === 'vegan')!.reminderDays).toEqual([]);
      expect(plain.activities.calls).toBe(0);
    });
  });

  describe('status page facts (seller certificate pages, PR 1)', () => {
    const ZONE = 'Australia/Brisbane';
    const policy = () => reviewPolicies.policyFor(market);
    const expiryPolicy = () => new MarketConfigExpiryPolicy(markets).policyFor(market);
    const reasonFor = (outcome: 'changes-requested' | 'declined' | 'revoked') =>
      policy().reasons.find((reason) => reason.outcomes.includes(outcome))!;

    /** A submitted halal certificate whose draft expires on `expiryDate`. */
    async function submitted(r: Rig, expiryDate = '2027-12-31') {
      r.certificates.issuerNames.set(r.activeIssuer.id, 'Halal Authority');
      const certificateId = await newHalal(r);
      await unwrap(
        r.saveDraft.execute(r.contextOf(), { certificateId, draft: draftOf(r, { expiryDate }) }),
      );
      await unwrap(r.upload.execute(r.contextOf(), { certificateId, data: b64(PDF) }));
      const sent = await unwrap(r.submit.execute(r.contextOf(), { certificateId }));
      return { certificateId, submissionId: sent.submissionId };
    }

    /** Plays the approval: the boundary is 00:00 after the expiry date in the seller's zone. */
    function approve(r: Rig, certificateId: string, expiryDate: string) {
      const root = r.certificates.certificates.get(certificateId)!;
      const submissionId = root.pendingSubmissionId!;
      r.certificates.decisions.set(submissionId, 'approved');
      r.certificates.decisionDetails.set(submissionId, {
        approvedZone: ZONE,
        decidedAt: r.clock.now(),
      });
      root.status = 'approved';
      root.approvedSubmissionId = submissionId;
      root.pendingSubmissionId = null;
      root.pendingKind = null;
      root.approvedBoundaryAt = Temporal.PlainDate.from(expiryDate)
        .add({ days: 1 })
        .toZonedDateTime(ZONE)
        .toInstant();
      root.version += 1;
    }

    it('names the issuer, the expiry, the renewal day, the days left and the banner tone', async () => {
      const r = rig();
      const certificateId = await newHalal(r);
      r.certificates.issuerNames.set(r.activeIssuer.id, 'Halal Authority');
      await unwrap(r.saveDraft.execute(r.contextOf(), { certificateId, draft: draftOf(r) }));
      const draft = (await unwrap(r.list.execute(r.contextOf(), {}))).certificates[0]!;
      expect(draft).toMatchObject({
        issuerName: 'Halal Authority',
        validUntil: null,
        renewalSubmitBy: null,
        daysLeft: null,
        bannerTone: null,
      });

      // T0 is 10:00 on 16 Oct in Brisbane: 30 Oct is 14 local days ahead.
      const other = rig();
      const { certificateId: expiring } = await submitted(other, '2026-10-30');
      approve(other, expiring, '2026-10-30');
      const rowAt = async () =>
        (await unwrap(other.list.execute(other.contextOf(), {}))).certificates[0]!;
      const submitByDays = expiryPolicy().renewalSubmitByDays;
      expect(await rowAt()).toMatchObject({
        status: 'approved-expiring',
        issuerName: 'Halal Authority',
        validUntil: '2026-10-30',
        renewalSubmitBy: Temporal.PlainDate.from('2026-10-30')
          .subtract({ days: submitByDays })
          .toString(),
        daysLeft: 14,
        bannerTone: 'info',
      });
      // Both Markets have a later threshold above 9 days and none at 1 day but the last.
      other.clock.advance(Temporal.Duration.from({ hours: 24 * 5 }));
      expect(await rowAt()).toMatchObject({ daysLeft: 9, bannerTone: 'attention' });
      other.clock.advance(Temporal.Duration.from({ hours: 24 * 8 }));
      expect(await rowAt()).toMatchObject({ daysLeft: 1, bannerTone: 'attention' });
      other.clock.advance(Temporal.Duration.from({ hours: 24 }));
      expect(await rowAt()).toMatchObject({ daysLeft: 0, bannerTone: 'critical' });
      other.clock.advance(Temporal.Duration.from({ hours: 24 }));
      expect(await rowAt()).toMatchObject({
        status: 'expired',
        validUntil: '2026-10-30',
        daysLeft: -1,
        bannerTone: 'critical',
      });
    });

    it('starts the expiring status on the reminder days of the type, not of the Market', async () => {
      const r = rig();
      r.certificates.reminderDays.set(r.halal.revisionId, [60, 5]);
      // 30 Nov is 45 local days ahead: before the first day of the Market.
      const { certificateId } = await submitted(r, '2026-11-30');
      approve(r, certificateId, '2026-11-30');
      const row = async () => (await unwrap(r.list.execute(r.contextOf(), {}))).certificates[0]!;
      expect(await row()).toMatchObject({ status: 'approved-expiring', bannerTone: 'info' });
      const detail = await unwrap(r.read.execute(r.contextOf(), { certificateId }));
      expect(detail.certificate).toMatchObject({ status: 'approved-expiring', bannerTone: 'info' });
      // 9 days left is past a day of the Market, not past the type's 5.
      r.clock.advance(Temporal.Duration.from({ hours: 24 * 36 }));
      expect(await row()).toMatchObject({ daysLeft: 9, bannerTone: 'info' });
      r.clock.advance(Temporal.Duration.from({ hours: 24 * 5 }));
      expect(await row()).toMatchObject({ daysLeft: 4, bannerTone: 'attention' });
    });

    it('gives no banner tone while a renewal waits, and keeps the certificate in force beside it', async () => {
      const r = rig();
      const { certificateId } = await submitted(r, '2026-11-05');
      approve(r, certificateId, '2026-11-05');
      await unwrap(
        r.saveDraft.execute(r.contextOf(), {
          certificateId,
          draft: draftOf(r, { certificateNumber: 'HC-2027-002', expiryDate: '2027-11-05' }),
        }),
      );
      await unwrap(r.submit.execute(r.contextOf(), { certificateId }));
      const read = await unwrap(r.read.execute(r.contextOf(), { certificateId }));
      expect(read.certificate).toMatchObject({
        status: 'approved-renewal-pending',
        validUntil: '2026-11-05',
        bannerTone: null,
      });
      expect(read.inForce).toEqual({
        issuerId: r.activeIssuer.id,
        issuerName: 'Halal Authority',
        certificateNumber: 'HC-2026-001',
        issueDate: '2026-01-01',
        expiryDate: '2026-11-05',
        approvedAt: T0.toString(),
      });
      expect(read.draft.certificateNumber).toBe('HC-2027-002');
      expect(read.history.map((entry) => entry.event)).toEqual([
        'renewal-submitted',
        'approved',
        'submitted',
      ]);
    });

    it("shows the reason, the next step and the reviewer's text of a request for changes", async () => {
      const r = rig();
      const { certificateId, submissionId } = await submitted(r);
      const reason = reasonFor('changes-requested');
      const sealed = await r.deps.cipher.seal(
        market,
        r.sellerId,
        'decision-reason-text',
        'The scan shows 30 June 2026.',
      );
      r.clock.advance(Temporal.Duration.from({ hours: 2 }));
      r.certificates.decisions.set(submissionId, 'changes-requested');
      r.certificates.decisionDetails.set(submissionId, {
        reasonCode: reason.code,
        reasonTextCiphertext: sealed.ok ? sealed.value : null,
        decidedAt: r.clock.now(),
      });
      const root = r.certificates.certificates.get(certificateId)!;
      root.status = 'changes-needed';
      root.pendingSubmissionId = null;
      root.pendingKind = null;

      const read = await unwrap(r.read.execute(r.contextOf(), { certificateId }));
      expect(read.certificate.status).toBe('changes-needed');
      expect(read.decision).toEqual({
        outcome: 'changes-requested',
        reasonCode: reason.code,
        reasonLabel: reason.label,
        nextStep: reason.nextStep,
        reasonText: 'The scan shows 30 June 2026.',
        decidedAt: r.clock.now().toString(),
      });
      expect(read.inForce).toBeNull();
      expect(read.history).toEqual([
        { event: 'changes-requested', reasonLabel: reason.label, at: r.clock.now().toString() },
        { event: 'submitted', reasonLabel: null, at: T0.toString() },
      ]);
      // The list carries no decision, history or decrypted text.
      const listed = JSON.stringify(await unwrap(r.list.execute(r.contextOf(), {})));
      expect(listed).not.toContain('The scan shows');
      expect(listed).not.toContain('decision');
    });

    it('shows a revoke with its reason label but never the admin note, and nothing in force', async () => {
      const r = rig();
      const { certificateId } = await submitted(r, '2027-06-30');
      approve(r, certificateId, '2027-06-30');
      const reason = reasonFor('revoked');
      r.clock.advance(Temporal.Duration.from({ hours: 5 }));
      r.certificates.recordEvents.set(certificateId, [
        { toStatus: 'revoked', reasonCode: reason.code, occurredAt: r.clock.now() },
      ]);
      r.certificates.certificates.get(certificateId)!.status = 'revoked';
      const read = await unwrap(r.read.execute(r.contextOf(), { certificateId }));
      expect(read.certificate).toMatchObject({
        status: 'revoked',
        validUntil: null,
        bannerTone: null,
      });
      expect(read.decision).toMatchObject({
        outcome: 'revoked',
        reasonLabel: reason.label,
        reasonText: null,
      });
      expect(read.inForce).toBeNull();
      expect(read.history[0]).toMatchObject({ event: 'revoked', reasonLabel: reason.label });
    });

    it('never names who decided, nor any account', async () => {
      const r = rig();
      const { certificateId, submissionId } = await submitted(r);
      r.certificates.decisions.set(submissionId, 'declined');
      r.certificates.decisionDetails.set(submissionId, { reasonCode: reasonFor('declined').code });
      const root = r.certificates.certificates.get(certificateId)!;
      root.status = 'declined';
      root.pendingSubmissionId = null;
      root.pendingKind = null;
      const context = r.contextOf();
      const read = await unwrap(r.read.execute(context, { certificateId }));
      expect(read.decision).toMatchObject({ outcome: 'declined' });
      const text = JSON.stringify(read);
      if (context.actor.kind === 'authenticated') {
        expect(text).not.toContain(context.actor.accountId);
      }
      expect(text).not.toMatch(/accountId|actor/u);
    });

    it('answers unavailable, never a silent "no text", when the key service fails', async () => {
      const r = rig();
      const { certificateId, submissionId } = await submitted(r);
      const sealed = await r.deps.cipher.seal(market, r.sellerId, 'decision-reason-text', 'x');
      r.certificates.decisions.set(submissionId, 'changes-requested');
      r.certificates.decisionDetails.set(submissionId, {
        reasonCode: reasonFor('changes-requested').code,
        reasonTextCiphertext: sealed.ok ? sealed.value : null,
      });
      const root = r.certificates.certificates.get(certificateId)!;
      root.status = 'changes-needed';
      root.pendingSubmissionId = null;
      root.pendingKind = null;
      const cipher = r.deps.cipher;
      const failing: CertificateFieldCipher = {
        seal: (m, seller, field, value) => cipher.seal(m, seller, field, value),
        hash: (m, seller, content) => cipher.hash(m, seller, content),
        open: (m, seller, field, value) =>
          field === 'decision-reason-text'
            ? Promise.reject(new Error('key service down'))
            : cipher.open(m, seller, field, value),
      };
      (r.deps as { cipher: CertificateFieldCipher }).cipher = failing;
      await expect(r.read.execute(r.contextOf(), { certificateId })).resolves.toEqual({
        ok: false,
        error: { code: 'access.unavailable' },
      });
    });

    it('gives the file limits with the options, from the intake itself', async () => {
      const r = rig();
      const { documentLimits } = await unwrap(r.options.execute(r.contextOf(), {}));
      expect(documentLimits).toEqual({
        mediaTypes: ['image/jpeg', 'image/png', 'application/pdf'],
        maxBytes: 10 * 1024 * 1024,
        maxFiles: 10,
        maxFilesPerRequirement: 3,
        maxPdfPages: 20,
        draftQuotaBytes: 200 * 1024 * 1024,
      });
    });
  });

  describe('failures of a dependency', () => {
    it('answers unavailable, never a pass, when the counters are down', async () => {
      const r = rig();
      r.counters.failing = true;
      await expect(r.create.execute(r.contextOf(), { typeCode: 'halal' })).resolves.toEqual({
        ok: false,
        error: { code: 'access.unavailable' },
      });
      expect(r.certificates.certificates.size).toBe(0);
    });

    it('answers unavailable when the registry cannot be read', async () => {
      const r = rig();
      (r.deps.types as unknown as { unavailable: boolean }).unavailable = true;
      await expect(r.create.execute(r.contextOf(), { typeCode: 'halal' })).resolves.toEqual({
        ok: false,
        error: { code: 'access.unavailable' },
      });
    });
  });
});
