import type { Id, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { Temporal } from '@mondapac/shared-kernel';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { MAX_STAGED_BYTES, MAX_STAGED_PHOTOS } from '../../domain/platform-import/photo-limits';
import type { ImportJob } from '../../domain/platform-import/platform-import-job';
import type { ImageProcessor } from '../ports/image-processor';
import { PlatformImportAddPhoto, photoNameKey } from './platform-import-add-photo.use-case';
import { PlatformImportPhotos } from './platform-import-photos.use-case';

// `platform-import.add-photo` and `platform-import.photos` in memory (photo studio phase 3h): the
// name is matched to a row, the picture is decoded once and kept privately, a replaced name frees its
// own size, and only the admin who uploaded the checked file may add.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const admitAll: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
const gate = createUseCaseGate(markets, admitAll);
const idOf = <K extends string>(n: number): Id<K> =>
  `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}` as Id<K>;
const IMPORT = idOf<'PlatformImport'>(900);
const b64 = (text: string): string => Buffer.from(text).toString('base64');

describe.each(['AU', 'ZZ'] as const)('platform-import photo step in market %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const me = idOf<'Account'>(5);
  const adminContext = (accountId: Id<'Account'> = me) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId,
        sessionId: idOf<'Session'>(6),
        sellerId: null,
      }),
    );

  function rig(
    options: {
      state?: ImportJob['state'];
      owner?: Id<'Account'>;
      listed?: readonly string[];
      staged?: { nameKey: string; bytes: number }[];
      process?: Awaited<ReturnType<ImageProcessor['process']>>;
      putFails?: boolean;
      noJob?: boolean;
    } = {},
  ) {
    const staged = options.staged ?? [];
    const stored = new Map<string, Buffer>();
    const calls: string[] = [];
    const unitOfWork = {
      run: async <T, E>(_m: MarketContext, work: () => Promise<Result<T, E>>) => work(),
    } as unknown as UnitOfWork;
    const importJobs = {
      find: () =>
        Promise.resolve(
          options.noJob === true
            ? null
            : ({
                id: IMPORT,
                state: options.state ?? 'checked',
                startedByAccountId: options.owner ?? me,
              } as unknown as ImportJob),
        ),
    };
    const photoJobs = {
      listedNames: () => Promise.resolve(options.listed ?? ['lamb.jpg', 'beef.jpg']),
      staged: () => Promise.resolve([...staged]),
      unstage: (_m: unknown, _id: unknown, nameKey: string) => {
        calls.push(`unstage:${nameKey}`);
        const at = staged.findIndex((photo) => photo.nameKey === nameKey);
        if (at >= 0) staged.splice(at, 1);
        return Promise.resolve();
      },
      stage: (_m: unknown, photo: { nameKey: string; bytes: number }) => {
        calls.push(`stage:${photo.nameKey}`);
        staged.push({ nameKey: photo.nameKey, bytes: photo.bytes });
        return Promise.resolve(true);
      },
    };
    const photoStore = {
      get: () => Promise.resolve(null),
      delete: (_m: unknown, _id: unknown, nameKey: string) => {
        calls.push(`delete:${nameKey}`);
        stored.delete(nameKey);
        return Promise.resolve();
      },
      put: (_m: unknown, _id: unknown, nameKey: string, bytes: Buffer) => {
        calls.push(`put:${nameKey}`);
        if (options.putFails === true) return Promise.reject(new Error('down'));
        stored.set(nameKey, bytes);
        return Promise.resolve();
      },
    };
    const imageProcessor = {
      process: () => {
        calls.push('decode');
        return Promise.resolve(options.process ?? { ok: true as const, value: [] });
      },
    } as unknown as ImageProcessor;
    const deps = {
      unitOfWork,
      importJobs: importJobs as never,
      photoJobs: photoJobs as never,
    };
    return {
      add: new PlatformImportAddPhoto(gate, {
        ...deps,
        photoStore,
        imageProcessor,
        clock: new FixedClock(Temporal.Instant.from('2026-12-11T00:00:00Z')),
      }),
      list: new PlatformImportPhotos(gate, deps),
      calls,
      stored,
      staged,
    };
  }

  it('matches a name the same way the file cleans it (path, case, spaces)', () => {
    expect(photoNameKey('Photos/Lamb  Side.JPG')).toBe('lamb side.jpg');
    expect(photoNameKey('   ')).toBeNull();
    expect(photoNameKey(7)).toBeNull();
  });

  it('decodes the picture once, records the name and keeps the bytes privately', async () => {
    const r = rig();
    const result = await r.add.execute(adminContext(), {
      importId: IMPORT,
      name: 'LAMB.jpg',
      data: b64('picture'),
    });
    expect(result).toEqual({ ok: true, value: { name: 'lamb.jpg' } });
    expect(r.calls).toEqual([
      'decode',
      'unstage:lamb.jpg',
      'stage:lamb.jpg',
      'delete:lamb.jpg',
      'put:lamb.jpg',
    ]);
    expect(r.stored.get('lamb.jpg')?.toString()).toBe('picture');
  });

  it('replaces a staged picture of the same name', async () => {
    const r = rig({ staged: [{ nameKey: 'lamb.jpg', bytes: 3 }] });
    await r.add.execute(adminContext(), { importId: IMPORT, name: 'lamb.jpg', data: b64('newer') });
    expect(r.staged).toEqual([{ nameKey: 'lamb.jpg', bytes: 5 }]);
  });

  it('answers import.photo-not-named for a name no ready row lists, decoding nothing', async () => {
    const r = rig();
    const result = await r.add.execute(adminContext(), {
      importId: IMPORT,
      name: 'other.jpg',
      data: b64('x'),
    });
    expect(result).toEqual({ ok: false, error: { code: 'import.photo-not-named' } });
    expect(r.calls).toEqual([]);
  });

  it.each(['queued', 'running', 'finished', 'stopped'] as const)(
    'is closed once the import is %s',
    async (state) => {
      const r = rig({ state });
      const result = await r.add.execute(adminContext(), {
        importId: IMPORT,
        name: 'lamb.jpg',
        data: b64('x'),
      });
      expect(result).toEqual({ ok: false, error: { code: 'import.photos-closed' } });
    },
  );

  it('treats the job of another admin and an unknown id alike', async () => {
    const other = rig({ owner: idOf<'Account'>(99) });
    const unknown = rig({ noJob: true });
    const input = { importId: IMPORT, name: 'lamb.jpg', data: b64('x') };
    expect(await other.add.execute(adminContext(), input)).toEqual({
      ok: false,
      error: { code: 'import.not-found' },
    });
    expect(await unknown.add.execute(adminContext(), input)).toEqual({
      ok: false,
      error: { code: 'import.not-found' },
    });
  });

  it('refuses a picture the upload would refuse, with its code, and stages nothing', async () => {
    const r = rig({ process: { ok: false, error: { code: 'file.too-small' } } });
    const result = await r.add.execute(adminContext(), {
      importId: IMPORT,
      name: 'lamb.jpg',
      data: b64('x'),
    });
    expect(result).toEqual({ ok: false, error: { code: 'file.too-small' } });
    expect(r.calls).toEqual(['decode']);
  });

  it('answers unavailable when the decoder is busy', async () => {
    const r = rig({ process: { ok: false, error: { code: 'file.busy' } } });
    const result = await r.add.execute(adminContext(), {
      importId: IMPORT,
      name: 'lamb.jpg',
      data: b64('x'),
    });
    expect(result).toEqual({ ok: false, error: { code: 'access.unavailable' } });
  });

  it('takes the name back when the picture cannot be written', async () => {
    const r = rig({ putFails: true });
    const result = await r.add.execute(adminContext(), {
      importId: IMPORT,
      name: 'lamb.jpg',
      data: b64('picture'),
    });
    expect(result).toEqual({ ok: false, error: { code: 'access.unavailable' } });
    expect(r.staged).toEqual([]);
  });

  it('stops at the picture cap and the byte cap, but lets a replacement through', async () => {
    const full = Array.from({ length: MAX_STAGED_PHOTOS }, (_, i) => ({
      nameKey: `p${i}.jpg`,
      bytes: 1,
    }));
    const atCap = rig({ staged: full });
    const input = { importId: IMPORT, name: 'lamb.jpg', data: b64('x') };
    expect(await atCap.add.execute(adminContext(), input)).toEqual({
      ok: false,
      error: { code: 'import.photos-limit' },
    });
    const heavy = rig({ staged: [{ nameKey: 'beef.jpg', bytes: MAX_STAGED_BYTES }] });
    expect(await heavy.add.execute(adminContext(), input)).toEqual({
      ok: false,
      error: { code: 'import.photos-limit' },
    });
    const replace = rig({ staged: [{ nameKey: 'lamb.jpg', bytes: MAX_STAGED_BYTES }] });
    expect((await replace.add.execute(adminContext(), input)).ok).toBe(true);
  });

  it('refuses a body that is not base64 or has a bad name or id', async () => {
    const r = rig();
    const bad = (input: object) => r.add.execute(adminContext(), input as never);
    expect(await bad({ importId: IMPORT, name: 'lamb.jpg', data: '***' })).toMatchObject({
      ok: false,
      error: { code: 'validation.failed' },
    });
    expect(await bad({ importId: IMPORT, name: '', data: b64('x') })).toMatchObject({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'name', code: 'format' }] },
    });
    expect(await bad({ importId: 'x', name: 'a.jpg', data: b64('x') })).toMatchObject({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'importId', code: 'format' }] },
    });
  });

  it('lists the names the rows ask for with which have a picture', async () => {
    const r = rig({ staged: [{ nameKey: 'beef.jpg', bytes: 9 }] });
    const result = await r.list.execute(adminContext(), { importId: IMPORT });
    expect(result).toEqual({
      ok: true,
      value: {
        names: [
          { name: 'lamb.jpg', staged: false },
          { name: 'beef.jpg', staged: true },
        ],
        stagedCount: 1,
        stagedBytes: 9,
        maxPhotos: MAX_STAGED_PHOTOS,
        maxBytes: MAX_STAGED_BYTES,
        open: true,
      },
    });
    const closed = rig({ state: 'finished' });
    const after = await closed.list.execute(adminContext(), { importId: IMPORT });
    expect(after).toMatchObject({ ok: true, value: { open: false } });
  });

  it('refuses a person who is not an admin', async () => {
    const r = rig();
    const customer = testCallContext(market, 'anonymous');
    const result = await r.add.execute(customer, {
      importId: IMPORT,
      name: 'a.jpg',
      data: b64('x'),
    });
    expect(result.ok).toBe(false);
  });
});
