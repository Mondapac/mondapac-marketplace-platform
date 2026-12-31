import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';

const MODULES = path.join(__dirname, '../src/modules');

/** Each `subscription({ ... })` of a source text, up to the next one. */
const declarationsIn = (text: string): string[] => text.split(/\bsubscription\(\{/).slice(1);
const ignoresDelivery = (declaration: string): boolean =>
  /handle:\s*(async\s*)?\(\s*(\w+)?\s*(,\s*_\w*\s*)?(,\s*\w+\s*)?\)/.test(declaration) &&
  !/\bdelivery\b/.test(declaration.replace(/\/\/.*$/gm, ''));

// The dispatcher counts a delivery as done only when the handler opened `runOnce` with it, called
// `deliveredWithoutInbox`, or declares `inbox: 'none'`. A handler that ignores its delivery does none
// of the first two, so without the third every success is sent again until it is given up.
describe('event subscribers that ignore their delivery', () => {
  const files = readdirSync(MODULES, { recursive: true, encoding: 'utf8' }).filter((file) =>
    file.endsWith('.subscriptions.ts'),
  );

  it("declare inbox: 'none'", () => {
    const missing = files.flatMap((file) =>
      declarationsIn(readFileSync(path.join(MODULES, file), 'utf8'))
        .filter((each) => ignoresDelivery(each) && !/inbox:\s*'none'/.test(each))
        .map((each) => `${file}: ${/name:\s*([\w.'-]+)/.exec(each)?.[1] ?? '?'}`),
    );
    expect(missing).toEqual([]);
    expect(files.length).toBeGreaterThan(20);
  });

  it('would find one', () => {
    const [bad, good] = declarationsIn(
      `subscription({ name: A, handle: async (event, _delivery, context) => { await x(); } }),
       subscription({ name: B, handle: async (event, delivery, context) => { await x(delivery); } })`,
    );
    expect(ignoresDelivery(bad!)).toBe(true);
    expect(ignoresDelivery(good!)).toBe(false);
  });
});
