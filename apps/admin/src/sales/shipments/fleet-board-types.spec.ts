import { describe, expect, it } from 'vitest';
import { durationParts, rowState, type FleetBoardRow } from './fleet-board-types.ts';

const row = (over: Partial<FleetBoardRow>): FleetBoardRow => ({
  fleet: 'zoom2u',
  displayName: 'Zoom2u',
  enabled: true,
  shipments: 0,
  active: 0,
  problems: 0,
  noUpdate: 0,
  medianBookedToDeliveredMinutes: null,
  feed: 'webhook',
  lastFeedAt: null,
  ...over,
});

describe('Fleet board rows', () => {
  it('names a fleet that is off, and one with nothing to show, instead of showing zeros', () => {
    expect(rowState(row({ enabled: false }))).toBe('inactive');
    expect(rowState(row({}))).toBe('empty');
    expect(rowState(row({ shipments: 3 }))).toBe('numbers');
    expect(rowState(row({ active: 1 }))).toBe('numbers');
    expect(rowState(row({ problems: 1 }))).toBe('numbers');
  });

  it('splits minutes into hours and minutes, and has no median for none', () => {
    expect(durationParts(null)).toBeNull();
    expect(durationParts(45)).toEqual({ hours: 0, minutes: 45 });
    expect(durationParts(125)).toEqual({ hours: 2, minutes: 5 });
  });
});
