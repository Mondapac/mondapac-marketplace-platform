import { takeTurns, TURN_MS } from './take-turns';

/** Work that holds the event loop, as a claim check does. */
const busy = (ms: number) => {
  for (const end = performance.now() + ms; performance.now() < end;);
};

describe('takeTurns', () => {
  it('lets other work run between the checks of a long loop', async () => {
    let others = 0;
    let going = true;
    const other = () => {
      others += 1;
      if (going) setImmediate(other);
    };
    setImmediate(other);

    const turn = takeTurns();
    for (let check = 0; check < 20; check += 1) {
      await turn();
      busy(TURN_MS + 1);
    }
    going = false;

    expect(others).toBeGreaterThanOrEqual(19);
  });
});
