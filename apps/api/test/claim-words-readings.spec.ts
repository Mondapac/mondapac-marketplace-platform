import { readFileSync } from 'node:fs';
import path from 'node:path';
import { hasClaimWordIn } from '@mondapac/shared-kernel';

// The texts are data beside this test: the shared kernel holds only .ts files and imports only itself.
interface Reading {
  readonly refused: readonly string[];
  /** Claims that the check does not see, and ordinary texts that it refuses: known. */
  readonly stillPass: readonly string[];
  readonly ordinary: readonly string[];
  readonly falseAlarm: readonly string[];
}
/** The texts of the two separate readings of 2026-12-30 (docs/modules/languages/claim-words.md). */
const READINGS: Readonly<Record<'zh' | 'hi', Reading>> = JSON.parse(
  readFileSync(path.join(__dirname, 'claim-words-readings.json'), 'utf8'),
) as Record<'zh' | 'hi', Reading>;

describe.each(['zh', 'hi'] as const)('the two separate readings of %s', (language) => {
  const reading = READINGS[language];
  const refused = (texts: readonly string[]) =>
    texts.filter((text) => hasClaimWordIn(language, text));

  it('refuses the false claims that the readers wrote', () => {
    expect(refused(reading.refused)).toEqual(reading.refused);
    // At least 97 of 100, with what still passes named one by one.
    expect(reading.stillPass.length / reading.refused.length).toBeLessThan(0.035);
    expect(refused(reading.stillPass)).toEqual([]);
  });

  it('lets the ordinary texts of a shop through', () => {
    expect(refused(reading.ordinary)).toEqual([]);
    expect(refused(reading.falseAlarm)).toEqual(reading.falseAlarm);
  });
});
