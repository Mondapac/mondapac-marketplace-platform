import { Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { PrismaPlatformImportPhotoRepository } from '../../src/modules/catalog/infrastructure/prisma-platform-import-photo.repository';
import { PrismaPlatformImportRepository } from '../../src/modules/catalog/infrastructure/prisma-platform-import.repository';
import type { NewImportJob } from '../../src/modules/catalog/application/ports/platform-import.repository';
import type { ImportRowRecord } from '../../src/modules/catalog/domain/platform-import/platform-import-job';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl } from './test-database';

// The staged pictures of the admin import's photo step on PostgreSQL, for both Market fixtures
// (catalog data design 3.29-2; migration 20261211120000_catalog_platform_import_photos): a name is
// staged once, the totals, the names the ready rows list, the cascade with the job, the CHECKs and
// the Market boundary.

const T0 = Temporal.Instant.from('2026-12-11T00:00:00Z');
let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));

describe.each(TEST_MARKETS)(
  'platform import photos in market %s (database integration)',
  (code) => {
    const market = marketOf(code);
    const other = marketOf(otherMarketOf(code));
    let owner: Client;
    let persistence: Persistence;
    let jobs: PrismaPlatformImportRepository;
    let photos: PrismaPlatformImportPhotoRepository;

    beforeAll(async () => {
      owner = new Client({ connectionString: ownerTestDatabaseUrl() });
      await owner.connect();
      persistence = createPersistence();
      jobs = new PrismaPlatformImportRepository(persistence.service);
      photos = new PrismaPlatformImportPhotoRepository(persistence.service);
    });
    afterAll(async () => {
      await owner.end();
      await persistence.close();
    });

    const inUnit = <T>(target: MarketContext, work: () => Promise<T>): Promise<T> =>
      persistence.unitOfWork
        .run(target, async () => ({ ok: true as const, value: await work() }))
        .then((result) => {
          if (!result.ok) throw new Error('unit failed');
          return result.value;
        });

    function jobOf(): NewImportJob {
      const id = uuid7() as Id<'PlatformImport'>;
      return {
        id,
        startedByAccountId: uuid7() as Id<'Account'>,
        startedBySessionId: uuid7() as Id<'Session'>,
        format: 'csv',
        fileLabel: 'products.csv',
        fileKey: `catalog/imports/${code}/${id}`,
        fileSha256: 'ab'.repeat(32),
        fileBytes: 100,
        totalRows: 3,
        readyRows: 2,
        errorRows: 1,
        warningRows: 0,
        ignoredColumns: [],
        createdAt: T0,
        checkedAt: T0,
      } as unknown as NewImportJob;
    }
    const row = (
      rowNumber: number,
      checkState: 'ready' | 'error',
      images: string[] | undefined,
    ): ImportRowRecord => ({
      rowNumber,
      checkState,
      issues: [],
      summary: { title: `P${rowNumber}`, category: 'Meat', typeCode: 'simple', brand: 'F', images },
      runState: checkState === 'ready' ? 'pending' : 'skipped',
      runCode: null,
      productId: null,
      productCode: null,
    });

    async function seeded() {
      const job = jobOf();
      await inUnit(market, () =>
        jobs.add(market, job, [
          row(2, 'ready', ['lamb.jpg', 'side.jpg']),
          row(3, 'ready', ['lamb.jpg']),
          row(4, 'error', ['ignored.jpg']),
          // A row checked before photo studio phase 3h has no images in its summary.
        ]),
      );
      return job.id;
    }

    it('lists the distinct names of the READY rows, in file order, and none of an error row', async () => {
      const id = await seeded();
      expect(await inUnit(market, () => photos.listedNames(market, id))).toEqual([
        'lamb.jpg',
        'side.jpg',
      ]);
    });

    it('stages a name once: a second stage of the same name changes nothing', async () => {
      const id = await seeded();
      const stage = (bytes: number) =>
        inUnit(market, () =>
          photos.stage(market, { jobId: id, nameKey: 'lamb.jpg', bytes, stagedAt: T0 }),
        );
      expect(await stage(10)).toBe(true);
      expect(await stage(99)).toBe(false);
      expect(await inUnit(market, () => photos.staged(market, id))).toEqual([
        { nameKey: 'lamb.jpg', bytes: 10 },
      ]);
    });

    it('counts the pictures and bytes of a job, and an unstaged name goes', async () => {
      const id = await seeded();
      for (const [nameKey, bytes] of [
        ['lamb.jpg', 10],
        ['side.jpg', 25],
      ] as const) {
        await inUnit(market, () =>
          photos.stage(market, { jobId: id, nameKey, bytes, stagedAt: T0 }),
        );
      }
      expect(await inUnit(market, () => photos.totals(market, id))).toEqual({
        count: 2,
        bytes: 35,
      });
      await inUnit(market, () => photos.unstage(market, id, 'lamb.jpg'));
      expect(await inUnit(market, () => photos.totals(market, id))).toEqual({
        count: 1,
        bytes: 25,
      });
      expect(
        await inUnit(market, () => photos.totals(market, uuid7() as Id<'PlatformImport'>)),
      ).toEqual({
        count: 0,
        bytes: 0,
      });
    });

    it("leaves the other Market blind to the job's names", async () => {
      const id = await seeded();
      await inUnit(market, () =>
        photos.stage(market, { jobId: id, nameKey: 'lamb.jpg', bytes: 1, stagedAt: T0 }),
      );
      expect(await inUnit(other, () => photos.staged(other, id))).toEqual([]);
      expect(await inUnit(other, () => photos.listedNames(other, id))).toEqual([]);
    });

    it('goes with the job (the cascade), as the file does', async () => {
      const id = await seeded();
      await inUnit(market, () =>
        photos.stage(market, { jobId: id, nameKey: 'lamb.jpg', bytes: 1, stagedAt: T0 }),
      );
      await owner.query(
        'DELETE FROM catalog.platform_import_jobs WHERE market_id = $1 AND id = $2',
        [code, id],
      );
      const left = await owner.query(
        'SELECT 1 FROM catalog.platform_import_photos WHERE market_id = $1 AND job_id = $2',
        [code, id],
      );
      expect(left.rowCount).toBe(0);
    });

    it.each([
      ['an upper-case name', 'Lamb.jpg', 10],
      ['a name with a control character', 'la\u0001mb.jpg', 10],
      ['an empty name', '', 10],
      ['no bytes', 'lamb.jpg', 0],
      ['more than the 4 MiB upload cap', 'lamb.jpg', 4194305],
    ])('refuses %s at the database', async (_label, nameKey, bytes) => {
      const id = await seeded();
      await expect(
        inUnit(market, () => photos.stage(market, { jobId: id, nameKey, bytes, stagedAt: T0 })),
      ).rejects.toThrow();
    });

    it('gives the application no UPDATE on the table', async () => {
      const { rows } = await owner.query<{ privilege_type: string }>(
        `SELECT privilege_type FROM information_schema.role_table_grants
       WHERE grantee = 'mondapac_app' AND table_schema = 'catalog' AND table_name = 'platform_import_photos'
       ORDER BY privilege_type`,
      );
      expect(rows.map((r) => r.privilege_type)).toEqual(['DELETE', 'INSERT', 'SELECT']);
    });
  },
);
