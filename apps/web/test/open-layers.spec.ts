import { describe, expect, it } from 'vitest';
import {
  LAYER_RULES,
  closesPopup,
  coversPage,
  holdsPopup,
  type OpenLayers,
} from '../src/shell/open-layers.ts';

// The contract of design popup-upgrade v3, section 7.2, written out by hand: a change of a rule must
// be a change of this table too.
const CONTRACT: Record<keyof OpenLayers, [holds: boolean, closes: boolean, covers: boolean]> = {
  megaPanel: [true, false, false],
  megaDrawer: [true, true, true],
  browse: [true, true, true],
  search: [true, true, true],
  filters: [true, true, true],
  cart: [true, true, true],
  login: [true, true, true],
  account: [true, true, true],
  deliver: [true, true, true],
  language: [true, true, false],
  dialog: [true, true, true],
  pageWindow: [true, true, false],
  assistant: [true, true, false],
  oneTap: [true, true, false],
};
const LAYERS = Object.keys(LAYER_RULES) as (keyof OpenLayers)[];
const open = (...names: (keyof OpenLayers)[]) =>
  Object.fromEntries(
    LAYERS.map((layer) => [layer, names.includes(layer)]),
  ) as unknown as OpenLayers;

describe('open layers', () => {
  it.each(LAYERS)('%s follows the contract', (layer) => {
    const layers = open(layer);
    expect([holdsPopup(layers), closesPopup(layers), coversPage(layers)]).toEqual(CONTRACT[layer]);
  });

  it('nothing open neither holds, closes nor covers', () => {
    expect([holdsPopup(open()), closesPopup(open()), coversPage(open())]).toEqual([
      false,
      false,
      false,
    ]);
  });

  it('one closing layer is enough beside a holding one', () => {
    expect(closesPopup(open('megaPanel', 'assistant'))).toBe(true);
  });
});
