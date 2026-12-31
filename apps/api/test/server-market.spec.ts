import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const REPO_ROOT = path.resolve(__dirname, '../../..');
const NAMES = {
  WEB_DOMAIN: 'www.example.com',
  SELLER_DOMAIN: 'seller.example.com',
  ADMIN_DOMAIN: 'admin.example.com',
  API_DOMAIN: 'api.example.com',
  MAIL_FROM_ADDRESS: 'no-reply@example.com',
};

describe('the Market file of a server', () => {
  let out: string;
  beforeEach(() => (out = mkdtempSync(path.join(tmpdir(), 'server-market-'))));
  afterEach(() => rmSync(out, { recursive: true, force: true }));
  const run = (env: Record<string, string>) =>
    spawnSync(
      process.execPath,
      [path.join(REPO_ROOT, 'scripts/deploy/server-market.mjs'), 'AU', out],
      { encoding: 'utf8', env },
    );

  it('puts the names of the server where the committed file has placeholders, and changes no more', () => {
    const answer = run(NAMES);
    expect(answer.stderr).toBe('');
    const committed = readFileSync(path.join(REPO_ROOT, 'config/markets/AU.json'), 'utf8');
    const written = readFileSync(path.join(out, 'AU.json'), 'utf8');
    const undone = written
      .replaceAll('no-reply@example.com', 'no-reply@au.mondapac.test')
      .replaceAll('https://www.example.com', 'https://storefront.au.mondapac.test')
      .replace(/https:\/\/(seller|admin|api)\.example\.com/g, 'https://$1.au.mondapac.test');
    expect(undone).toBe(committed);
    const left = new Set(written.match(/[a-z.-]*mondapac\.test/g));
    expect([...left].sort()).toEqual(['agent.au.mondapac.test', 'drive-api.mondapac.test']);
  });

  it.each([
    ['WEB_DOMAIN', 'https://www.example.com'],
    ['API_DOMAIN', ''],
    ['MAIL_FROM_ADDRESS', 'no-reply'],
  ])('refuses %s=%s', (name, value) => {
    const answer = run({ ...NAMES, [name]: value });
    expect(answer.status).toBe(1);
    expect(answer.stderr).toContain(name);
  });
});
