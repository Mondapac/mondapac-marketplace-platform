/**
 * For the tests that guard a pattern against a backtracking blow-up. A wall clock also counts the
 * time other processes take from a busy CI machine, so this reads the CPU time of this thread, and
 * asks two things: the text is read within a limit, and a text four times as long takes about four
 * times as long (a quadratic pattern takes sixteen).
 */

/** The part of Node's `process` used here: this package is framework-free and has no Node types. */
declare const process: {
  threadCpuUsage(since?: CpuUsage): CpuUsage;
};
interface CpuUsage {
  readonly user: number;
  readonly system: number;
}

const GROWTH = 4;
/** Half way, as a factor, between linear (4) and quadratic (16). */
const MOST_GROWTH = 8;
const MOST_ROUNDS = 5;
/** Noise does not make a reading this many times slower: no more rounds, so a blow-up fails soon. */
const HOPELESS = 3;

/** Some machines count CPU time in steps of about 10 ms, so a shorter reading is repeated. */
const ENOUGH_MILLIS = 50;

/** The CPU time of one reading, as the mean of as many as it takes to measure it. */
function cpuMillis(read: () => unknown): number {
  for (let times = 1; ; times *= 2) {
    const before = process.threadCpuUsage();
    for (let time = 0; time < times; time += 1) read();
    const used = process.threadCpuUsage(before);
    const millis = (used.user + used.system) / 1000;
    if (millis >= ENOUGH_MILLIS) return millis / times;
  }
}

/**
 * What is wrong with the time `read` takes on `word` repeated to `length` characters, or null.
 * The least of several readings counts: other work can only add time to one, never take it away.
 */
export function timeProblem(
  read: (text: string) => unknown,
  { word, length, limitMillis }: { word: string; length: number; limitMillis: number },
): string | null {
  const long = word.repeat(Math.ceil(length / word.length));
  const short = word.repeat(Math.ceil(length / GROWTH / word.length));
  let longMillis = Infinity;
  let shortMillis = Infinity;
  for (let round = 0; round < MOST_ROUNDS; round += 1) {
    // Twice before the long one: the first call may also compile the patterns.
    shortMillis = Math.min(
      shortMillis,
      cpuMillis(() => read(short)),
      cpuMillis(() => read(short)),
    );
    longMillis = Math.min(
      longMillis,
      cpuMillis(() => read(long)),
    );
    if (longMillis < limitMillis && longMillis < shortMillis * MOST_GROWTH) return null;
    if (longMillis > limitMillis * HOPELESS) break;
  }
  return (
    `"${word}" repeated to ${length} characters took ${longMillis.toFixed(1)} ms of CPU time ` +
    `(limit ${limitMillis}), a quarter of it ${shortMillis.toFixed(1)} ms (at most ${MOST_GROWTH} times less)`
  );
}
