import { readFileSync } from 'node:fs';
import path from 'node:path';

// The tests and CI run bootstrap-dev.sql; a server runs bootstrap-staging.sh. A role or a setting that
// is only in one of them would pass every test and be missing on the server.

const read = (file: string) =>
  readFileSync(path.resolve(__dirname, '../../../scripts/db', file), 'utf8');

/** The statements between BEGIN and COMMIT, without comments, line breaks and the passwords. */
function statements(text: string): string[] {
  return text
    .slice(text.indexOf('\nBEGIN;\n'), text.indexOf('\nCOMMIT;'))
    .replace(/--.*$/gm, '')
    .replace(/PASSWORD\s+:?'\w+'/g, 'PASSWORD <set>')
    .split(';')
    .map((statement) => statement.replace(/\s+/g, ' ').trim())
    .filter((statement) => statement !== '');
}

describe('the database roles of a server', () => {
  it('are made by the same statements as those of development and CI', () => {
    // Only a development volume can hold objects of an old superuser, so only its file looks for them.
    const development = read('bootstrap-dev.sql').replace(
      /DO \$ownership\$[\s\S]*?\$ownership\$;/,
      '',
    );
    const withoutHints = (list: string[]) =>
      list.map((statement) => statement.replace(/USING HINT = .*/, ''));

    const server = withoutHints(statements(read('bootstrap-staging.sh')));
    expect(server.length).toBeGreaterThan(20);
    expect(server).toEqual(withoutHints(statements(development)));
  });

  it('get a password each from the environment', () => {
    const names = [...read('bootstrap-staging.sh').matchAll(/PASSWORD :'(\w+)'/g)].map((m) => m[1]);
    expect(new Set(names).size).toBe(4);
    expect(names).toHaveLength(4);
  });
});
