import { readFileSync } from 'node:fs';
import path from 'node:path';
import { runInNewContext } from 'node:vm';

// The monitor of the audit log's outside copy runs in another AWS account, so its code is inside
// scripts/deploy/audit-anchor.template.yaml (docs/design/domain/platform-audit.md 8 (d)). This runs
// that code against a bucket in memory. It does not prove the rest of the template: the checks on a
// real bucket are in docs/security/runbooks/audit-anchor.md.

const REPO_ROOT = path.resolve(__dirname, '../../..');
const read = (file: string) => readFileSync(path.join(REPO_ROOT, file), 'utf8');

/** The text of the function: the block under `ZipFile: |`, as far as it is indented. */
function monitorSource(): string {
  const template = read('scripts/deploy/audit-anchor.template.yaml');
  const [, block = ''] = /ZipFile: \|\n((?: {10}.*\n|\n)+)/.exec(template) ?? [];
  return block.replace(/^ {10}/gm, '');
}

const HOUR = 60 * 60 * 1000;

describe('the monitor of the outside copy', () => {
  let objects: Map<string, { body: string; written: number }>;
  let failure: Error | null;

  beforeEach(() => {
    objects = new Map();
    failure = null;
  });

  /** A full verification without a finding, written now: the cases below are about heartbeats. */
  const verified = (marketId: string, writtenAt: string, name = writtenAt.slice(0, 13)) =>
    objects.set(`audit-anchors/${marketId}/verified/${name}`, {
      body: JSON.stringify({ kind: 'verified', marketId }),
      written: Date.parse(writtenAt),
    });
  const verifiedAll = (writtenAt: string) => {
    verified('AU', writtenAt);
    verified('ZZ', writtenAt);
  };

  const heartbeat = (marketId: string, writtenAt: string, over: Record<string, unknown> = {}) => {
    const key = `audit-anchors/${marketId}/heartbeat/${writtenAt.slice(0, 10)}`;
    objects.set(key, {
      body: JSON.stringify({ kind: 'heartbeat', marketId, ...over }),
      written: Date.parse(writtenAt),
    });
    return key;
  };

  /** Runs the function at `now` and answers the line it writes. */
  async function lineAt(now: string): Promise<string> {
    class GetObjectCommand {
      constructor(readonly input: { Bucket: string; Key: string }) {}
    }
    class S3Client {
      send({ input }: GetObjectCommand) {
        expect(input.Bucket).toBe('mondapac-audit');
        if (failure !== null) return Promise.reject(failure);
        const found = objects.get(input.Key);
        if (found === undefined) {
          return Promise.reject(Object.assign(new Error('none'), { name: 'NoSuchKey' }));
        }
        return Promise.resolve({
          LastModified: new Date(found.written),
          ContentLength: found.body.length,
          Body: { destroy: () => undefined, transformToString: () => Promise.resolve(found.body) },
        });
      }
    }
    const lines: string[] = [];
    const exported: { handler?: () => Promise<void> } = {};
    class DateAt extends Date {
      static override now = () => Date.parse(now);
    }
    runInNewContext(monitorSource(), {
      require: (name: string) => {
        expect(name).toBe('@aws-sdk/client-s3');
        return { S3Client, GetObjectCommand };
      },
      exports: exported,
      process: { env: { BUCKET: 'mondapac-audit', MARKETS: 'AU,ZZ' } },
      console: { log: (line: string) => lines.push(line) },
      Date: DateAt,
    });
    await exported.handler!();
    expect(lines).toHaveLength(1);
    return lines[0]!;
  }

  it('says fresh while every Market has a heartbeat of the last 25 hours', async () => {
    heartbeat('AU', '2026-10-08T00:00:05Z');
    heartbeat('ZZ', '2026-10-08T14:00:00Z');
    verifiedAll('2026-10-08T14:20:00Z');
    await expect(lineAt('2026-10-08T23:59:00Z')).resolves.toBe('audit-anchor.fresh');
    // The heartbeat of the new date is a few minutes away: yesterday's still counts.
    await expect(lineAt('2026-10-09T00:59:00Z')).resolves.toBe('audit-anchor.fresh');
  });

  it('names a Market whose heartbeat of the new date did not come, for example behind a held sealer lock', async () => {
    heartbeat('AU', '2026-10-08T00:00:05Z');
    heartbeat('ZZ', '2026-10-08T14:00:00Z');
    verifiedAll('2026-10-09T01:00:00Z');
    await expect(lineAt('2026-10-09T01:01:00Z')).resolves.toBe('audit-anchor.late AU:heartbeat');
    verifiedAll('2026-10-10T00:00:00Z');
    await expect(lineAt('2026-10-10T00:00:00Z')).resolves.toBe(
      'audit-anchor.late AU:heartbeat,ZZ:heartbeat',
    );
  });

  it('names a Market without a clean full verification, for example behind a held verifier lock', async () => {
    heartbeat('AU', '2026-10-09T00:00:05Z');
    heartbeat('ZZ', '2026-10-09T00:00:05Z');
    verified('AU', '2026-10-08T06:10:00Z');
    verified('ZZ', '2026-10-09T09:00:00Z');
    await expect(lineAt('2026-10-09T10:09:00Z')).resolves.toBe('audit-anchor.fresh');
    await expect(lineAt('2026-10-09T10:11:00Z')).resolves.toBe('audit-anchor.late AU:verified');
    // One planted long before the hour it names is no proof for that hour.
    verified('AU', '2026-10-09T07:00:00Z', '2026-10-09T10');
    await expect(lineAt('2026-10-09T10:11:00Z')).resolves.toBe('audit-anchor.late AU:verified');
  });

  it('does not count one planted before its day, of another Market, too large or unreadable', async () => {
    heartbeat('ZZ', '2026-10-08T00:00:05Z');
    const key = heartbeat('AU', '2026-10-08T00:00:05Z');
    const now = '2026-10-08T10:00:00Z';
    verifiedAll(now);
    const real = objects.get(key)!;
    for (const planted of [
      { ...real, written: real.written - 2 * HOUR },
      { ...real, body: JSON.stringify({ kind: 'heartbeat', marketId: 'ZZ' }) },
      { ...real, body: real.body.padEnd(2000) },
      { ...real, body: 'junk' },
    ]) {
      objects.set(key, planted);
      await expect(lineAt(now)).resolves.toBe('audit-anchor.late AU:heartbeat');
    }
  });

  it('writes no fresh line when S3 refuses, so the alarm comes', async () => {
    failure = Object.assign(new Error('no'), { name: 'AccessDenied' });
    await expect(lineAt('2026-10-08T10:00:00Z')).rejects.toThrow('no');
  });
});

describe('the keys of the outside copy on the server', () => {
  it('reach the worker and the operator commands only', () => {
    const compose = read('docker-compose.prod.yml');
    const from = (service: string) => compose.indexOf(`\n  ${service}:`);
    const names = /AUDIT_ANCHOR_\w+:/g;
    expect(compose.slice(from('worker'), from('operator')).match(names)).toHaveLength(6);
    expect(compose.slice(from('operator'), from('proxy')).match(names)).toHaveLength(6);
    expect(compose.match(names)).toHaveLength(12);
  });
});
