import { evaluatePanelGate, type PanelGateInput } from './panel-gate';

const DONE: PanelGateInput = {
  texts: { done: 10, total: 10 },
  sensitive: { done: 2, total: 2 },
  pagesSeen: true,
};

describe('the publish gate of a panel', () => {
  it('is ready when every text is checked, the sensitive ones approved and the pages seen', () => {
    expect(evaluatePanelGate(DONE)).toEqual({
      ready: true,
      checksLeft: 0,
      checks: [
        { id: 'panel-texts', done: true, progress: { done: 10, total: 10 } },
        { id: 'sensitive-texts', done: true, progress: { done: 2, total: 2 } },
        { id: 'pages-seen', done: true, progress: null },
      ],
    });
  });

  it.each([
    [{ texts: { done: 9, total: 10 } }, 'panel-texts'],
    [{ sensitive: { done: 1, total: 2 } }, 'sensitive-texts'],
    [{ pagesSeen: false }, 'pages-seen'],
  ] as const)('is not ready with %j', (change, left) => {
    const answer = evaluatePanelGate({ ...DONE, ...change });
    expect(answer).toMatchObject({ ready: false, checksLeft: 1 });
    expect(answer.checks.filter((check) => !check.done).map((check) => check.id)).toEqual([left]);
  });

  it('is not ready when the texts of the panel were never synced', () => {
    const nothing = { done: 0, total: 0 };
    expect(
      evaluatePanelGate({ texts: nothing, sensitive: nothing, pagesSeen: true }),
    ).toMatchObject({
      ready: false,
      checksLeft: 2,
    });
  });

  it('needs no sensitive text when the panel has none', () => {
    expect(evaluatePanelGate({ ...DONE, sensitive: { done: 0, total: 0 } }).ready).toBe(true);
  });
});
