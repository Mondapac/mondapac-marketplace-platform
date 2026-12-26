/**
 * What can be open over (or beside) a buyer page, and what each does to the promotion popup and to
 * the page (design popup-upgrade v3, section 7.2). Every layer needs a line in `LAYER_RULES`: a new
 * overlay does not compile until its author has decided. The cookie bar is not here: it is page
 * content, holds a popup back and never takes one away (popup/promo-popup.tsx).
 */
export interface OpenLayers {
  /** The mega menu panel under the desktop bar. */
  readonly megaPanel: boolean;
  /** The mega menu drawer of the phone and tablet layout. */
  readonly megaDrawer: boolean;
  readonly browse: boolean;
  readonly search: boolean;
  readonly filters: boolean;
  readonly cart: boolean;
  readonly login: boolean;
  readonly account: boolean;
  readonly deliver: boolean;
  /** The language list of the header: a small panel, or a sheet on a phone, that locks the page itself. */
  readonly language: boolean;
  /** A page's own modal dialog (`dialogOpen`). A modal popup switches it on too. */
  readonly dialog: boolean;
  /** A window that keeps the page inert by itself, such as an enlarged photo (`usePageWindow`). */
  readonly pageWindow: boolean;
  /** The buyer assistant's chat, docked or as a sheet. */
  readonly assistant: boolean;
  /** A press in Google's One Tap window that is being answered; its own window is a `dialog` too. */
  readonly oneTap: boolean;
}

interface LayerRule {
  /** While it is open, a popup that has not shown yet waits. */
  readonly holdsPopup: boolean;
  /** When it opens, a popup on screen leaves, without counting as a close by the buyer. */
  readonly closesPopup: boolean;
  /** The page behind it is inert and does not scroll (./page-frame.tsx). */
  readonly coversPage: boolean;
}

const OVERLAY: LayerRule = { holdsPopup: true, closesPopup: true, coversPage: true };
/** Takes the buyer's attention, but the page frame leaves the page as it is. */
const BESIDE_PAGE: LayerRule = { ...OVERLAY, coversPage: false };

export const LAYER_RULES: Readonly<Record<keyof OpenLayers, LayerRule>> = {
  megaPanel: { holdsPopup: true, closesPopup: false, coversPage: false },
  megaDrawer: OVERLAY,
  browse: OVERLAY,
  search: OVERLAY,
  filters: OVERLAY,
  cart: OVERLAY,
  login: OVERLAY,
  account: OVERLAY,
  deliver: OVERLAY,
  language: BESIDE_PAGE,
  dialog: OVERLAY,
  pageWindow: BESIDE_PAGE,
  assistant: BESIDE_PAGE,
  oneTap: BESIDE_PAGE,
};

const LAYERS = Object.keys(LAYER_RULES) as readonly (keyof OpenLayers)[];
const some = (layers: OpenLayers, effect: keyof LayerRule) =>
  LAYERS.some((layer) => layers[layer] && LAYER_RULES[layer][effect]);

/** A popup that is still closed must wait. */
export const holdsPopup = (layers: OpenLayers): boolean => some(layers, 'holdsPopup');
/** A popup that is open must leave. */
export const closesPopup = (layers: OpenLayers): boolean => some(layers, 'closesPopup');
/** The page behind is inert and does not scroll. */
export const coversPage = (layers: OpenLayers): boolean => some(layers, 'coversPage');
