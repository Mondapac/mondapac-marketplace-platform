import { Temporal } from './time';
import { intersectSpans, spansOn, spansOutside, type TimeSpan } from './time-span';

const day = (n: number) => Temporal.Instant.from('2026-06-01T00:00:00Z').add({ hours: n * 24 });
const span = (from: number, to: number | null): TimeSpan => ({
  from: day(from),
  to: to === null ? null : day(to),
});
const step = (at: number, on: boolean) => ({ at: day(at), on });

describe('spansOn', () => {
  it('answers the time a history was on, from the asked instant only', () => {
    const steps = [step(1, true), step(5, false), step(8, true)];
    expect(spansOn(steps, day(0))).toEqual([span(1, 5), span(8, null)]);
    expect(spansOn(steps, day(3))).toEqual([span(3, 5), span(8, null)]);
    expect(spansOn(steps, day(6))).toEqual([span(8, null)]);
    expect(spansOn(steps, day(20))).toEqual([span(20, null)]);
  });

  it('was off before the first step, and joins steps that change nothing', () => {
    expect(spansOn([], day(0))).toEqual([]);
    expect(spansOn([step(2, false)], day(0))).toEqual([]);
    expect(spansOn([step(1, true), step(2, true), step(4, false), step(5, false)], day(0))).toEqual(
      [span(1, 4)],
    );
  });

  it('leaves out an empty span and keeps the spans apart when a step is dated too early', () => {
    expect(spansOn([step(3, true), step(3, false)], day(0))).toEqual([]);
    expect(spansOn([step(1, true), step(5, false), step(2, true)], day(0))).toEqual([
      span(1, 5),
      span(5, null),
    ]);
  });
});

describe('intersectSpans', () => {
  it('answers the common time, in order', () => {
    const a = [span(0, 10), span(20, null)];
    expect(intersectSpans(a, [span(5, 25), span(30, null)])).toEqual([
      span(5, 10),
      span(20, 25),
      span(30, null),
    ]);
    expect(intersectSpans([span(5, 25), span(30, null)], a)).toEqual([
      span(5, 10),
      span(20, 25),
      span(30, null),
    ]);
    expect(intersectSpans(a, a)).toEqual(a);
  });

  it('answers nothing for spans that only touch, or none', () => {
    expect(intersectSpans([span(0, 5)], [span(5, null)])).toEqual([]);
    expect(intersectSpans([span(0, null)], [])).toEqual([]);
  });
});

describe('spansOutside', () => {
  it('answers the time left between spans in any order that touch, overlap or hold each other', () => {
    const covered = [span(20, 25), span(3, 5), span(5, 8), span(21, 22), span(24, 30)];
    expect(spansOutside(covered, day(0))).toEqual([span(0, 3), span(8, 20), span(30, null)]);
    expect(spansOutside(covered, day(4))).toEqual([span(8, 20), span(30, null)]);
  });

  it('ends with an open span, and is whole without any', () => {
    expect(spansOutside([span(3, null), span(10, 12)], day(0))).toEqual([span(0, 3)]);
    expect(spansOutside([span(-5, null)], day(0))).toEqual([]);
    expect(spansOutside([], day(0))).toEqual([span(0, null)]);
  });

  it('is not cut by a span without any time', () => {
    expect(spansOutside([span(4, 4), span(9, 6)], day(0))).toEqual([span(0, null)]);
  });
});
