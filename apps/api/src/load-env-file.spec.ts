import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { loadEnvFile } from './load-env-file';

describe('loadEnvFile', () => {
  let dir: string;
  let file: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'mondapac-env-'));
    file = path.join(dir, '.env');
    writeFileSync(
      file,
      [
        'HOSTED_MARKETS=AU',
        'DATABASE_URL=postgresql://mondapac_api:x@localhost:5432/mondapac',
        'MIGRATION_DATABASE_URL=postgresql://mondapac_migrator:x@localhost:5432/mondapac',
        'WORKER_DATABASE_URL=postgresql://mondapac_worker_login:y@localhost:5432/mondapac',
        'OPERATOR_DATABASE_URL=postgresql://mondapac_operator_login:z@localhost:5432/mondapac',
        'LOG_LEVEL=debug',
      ].join('\n'),
    );
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('never hands the URL of the migration role, the worker or the operator to the application', () => {
    const env: NodeJS.ProcessEnv = {};

    loadEnvFile(file, env);

    expect(env).toEqual({
      HOSTED_MARKETS: 'AU',
      DATABASE_URL: 'postgresql://mondapac_api:x@localhost:5432/mondapac',
      LOG_LEVEL: 'debug',
    });
  });

  it('gives the worker its own login as DATABASE_URL, unless the environment has one', () => {
    const local: NodeJS.ProcessEnv = { APP_ROLE: 'worker' };
    const deployed: NodeJS.ProcessEnv = { APP_ROLE: 'worker', DATABASE_URL: 'postgresql://own' };

    loadEnvFile(file, local);
    loadEnvFile(file, deployed);

    expect(local.DATABASE_URL).toBe('postgresql://mondapac_worker_login:y@localhost:5432/mondapac');
    expect(local).not.toHaveProperty('WORKER_DATABASE_URL');
    expect(deployed.DATABASE_URL).toBe('postgresql://own');
  });

  it('gives the operator commands their own login as DATABASE_URL', () => {
    const env: NodeJS.ProcessEnv = { APP_ROLE: 'operator' };

    loadEnvFile(file, env);

    expect(env.DATABASE_URL).toBe('postgresql://mondapac_operator_login:z@localhost:5432/mondapac');
    expect(env).not.toHaveProperty('OPERATOR_DATABASE_URL');
  });

  it('keeps variables the environment already has', () => {
    const env: NodeJS.ProcessEnv = { LOG_LEVEL: 'warn' };

    loadEnvFile(file, env);

    expect(env.LOG_LEVEL).toBe('warn');
  });

  it('does nothing without a file', () => {
    const env: NodeJS.ProcessEnv = {};

    loadEnvFile(path.join(dir, 'missing.env'), env);

    expect(env).toEqual({});
  });
});
