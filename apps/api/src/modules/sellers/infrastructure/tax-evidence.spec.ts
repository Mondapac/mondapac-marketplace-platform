import sharp from 'sharp';
import type { Id } from '@mondapac/shared-kernel';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import { TaggedSubjectKeys } from '../../../../test/support/fake-subject-keys';
import { UnconfiguredMalwareScanner } from '../../../platform/malware/malware-scanner';
import { MemoryObjectStore } from '../../../platform/storage/disk-object-store';
import { MAX_TAX_EVIDENCE_BYTES } from '../application/ports/tax-evidence';
import { SubjectKeyTaxEvidenceVault } from './subject-key-tax-evidence';
import { ScanningTaxEvidenceIntake } from './tax-evidence-intake';

// The evidence files of a tax registration change (ADR-0073 decision 10.4): what may come in and
// how it is kept.

const SELLER = '01928a3c-0000-7000-8000-000000000001' as Id<'Seller'>;
const FILE = '01928a3c-0000-7000-8000-000000000002' as Id<'TaxEvidenceFile'>;
const clean = { configured: true, scan: () => Promise.resolve({ status: 'clean' } as const) };
const PDF = Buffer.from('%PDF-1.7\nregister extract');

describe('ScanningTaxEvidenceIntake', () => {
  const intake = new ScanningTaxEvidenceIntake(clean);

  it('refuses every file when no scanner is configured', async () => {
    const closed = new ScanningTaxEvidenceIntake(new UnconfiguredMalwareScanner());
    expect(await closed.inspect(PDF)).toEqual({
      ok: false,
      error: { code: 'file.scan-unavailable' },
    });
  });

  it('keeps a PDF as it came', async () => {
    expect(await intake.inspect(PDF)).toEqual({
      ok: true,
      value: { mediaType: 'application/pdf', bytes: PDF },
    });
  });

  it('writes a picture anew as JPEG, without what came with it', async () => {
    const picture = await sharp({
      create: { width: 600, height: 800, channels: 3, background: '#ffffff' },
    })
      .withExif({ IFD0: { Copyright: 'hidden note' } })
      .png()
      .toBuffer();
    const taken = await intake.inspect(picture);
    if (!taken.ok) throw new Error(taken.error.code);
    expect(taken.value.mediaType).toBe('image/jpeg');
    expect((await sharp(taken.value.bytes).metadata()).format).toBe('jpeg');
    expect(taken.value.bytes.includes('hidden note')).toBe(false);
  });

  it.each([
    ['nothing', Buffer.alloc(0), 'file.unreadable'],
    ['too much', Buffer.alloc(MAX_TAX_EVIDENCE_BYTES + 1), 'file.too-large'],
    ['a page of HTML', Buffer.from('<script>alert(1)</script>'), 'file.unsupported-type'],
  ])('refuses %s', async (_name, bytes, code) => {
    expect(await intake.inspect(bytes)).toEqual({ ok: false, error: { code } });
  });
});

describe('SubjectKeyTaxEvidenceVault', () => {
  const market = testMarketContext('AU', 'default');
  const setUp = async () => {
    const store = new MemoryObjectStore();
    const keys = new TaggedSubjectKeys();
    const vault = new SubjectKeyTaxEvidenceVault(store, keys.port);
    const sealed = await vault.seal(market, SELLER, FILE, PDF);
    if (!sealed.ok) throw new Error('seal');
    const { stored, ...file } = sealed.value;
    return { store, keys, vault, stored, file };
  };

  it('stores nothing itself and reads back what it sealed', async () => {
    const { store, vault, stored, file } = await setUp();
    expect(store.objects.size).toBe(0);
    expect(stored.includes(PDF)).toBe(false);
    await vault.put(file.objectKey, stored);
    expect(await vault.open(market, SELLER, file)).toEqual({ ok: true, value: PDF });
    await vault.discard(file.objectKey);
    expect(await vault.open(market, SELLER, file)).toEqual({ ok: true, value: null });
  });

  it('never opens changed bytes, another seller`s file, or one whose key is destroyed', async () => {
    const { store, keys, vault, stored, file } = await setUp();
    const changed = Buffer.from(stored);
    changed[changed.length - 1]! ^= 1;
    await store.put(file.objectKey, changed);
    await expect(vault.open(market, SELLER, file)).rejects.toThrow('do not match');
    await store.delete(file.objectKey);
    await store.put(file.objectKey, stored);
    const other = '01928a3c-0000-7000-8000-0000000000ff' as Id<'Seller'>;
    await expect(vault.open(market, other, file)).rejects.toThrow('authenticate');
    keys.destroyed = true;
    expect(await vault.open(market, SELLER, file)).toMatchObject({ ok: false });
  });
});
