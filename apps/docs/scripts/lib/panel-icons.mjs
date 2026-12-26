// The icons of the panels (packages/ui/src/icon/icon.tsx), read from the source, so the guides show
// the same shapes as the buttons they describe. In a page: `<i class="i-sliders"></i>`.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO } from './repo.mjs';

const FILE = 'packages/ui/src/icon/icon.tsx';
/** One entry of ICONS: `name: <path />,` or `name: ( ... ),`. */
const ENTRY = /^ {2}'?([a-z][a-z-]*)'?: (?:\(([\s\S]*?)\)|(<[^>]*\/>)),$/gm;

/** @returns {Map<string, string>} the name of each icon and its SVG shapes */
export function panelIcons(source = readFileSync(join(REPO, FILE), 'utf8')) {
  const icons = new Map();
  for (const [, name, several, one] of source.matchAll(ENTRY)) {
    icons.set(name, (several ?? one).replace(/<\/?>|\s*\n\s*/g, ''));
  }
  if (icons.size === 0)
    throw new Error(`No icon found in ${FILE}: correct ENTRY in panel-icons.mjs`);
  return icons;
}

/** Each icon as a mask, so it takes the colour of the text beside it, also in the dark theme. */
export const iconStyles = (icons) =>
  [...icons]
    .map(([name, shapes]) => {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#000" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${shapes}</svg>`;
      return `.i-${name} {\n  --icon: url("data:image/svg+xml,${encodeURIComponent(svg)}");\n}`;
    })
    .join('\n');

/** The names of the icons a page uses, in its text and in its diagrams. */
export const iconsIn = (text) =>
  [...text.matchAll(/<i class="i-([^"]*)"|\bicon: '([^']*)'/g)].map(
    ([, inText, inDiagram]) => inText ?? inDiagram,
  );
