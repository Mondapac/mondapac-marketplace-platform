// Small helpers for the pages that scripts write.

/** Text from the code, made safe to stand in a Markdown paragraph or table cell. */
export function plain(text) {
  // Code spans keep their text; everything else loses the characters Markdown and HTML would read.
  return String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .split(/(`[^`]*`)/)
    .map((part, index) =>
      index % 2 === 1
        ? part.replace(/\|/g, '\\|')
        : part
            .replace(/\\/g, '\\\\')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/([*_[\]|~`])/g, '\\$1'),
    )
    .join('');
}

export const code = (text) => (String(text) === '' ? '' : `\`${String(text).replace(/`/g, "'")}\``);
const cellCode = (text) => code(text).replace(/\|/g, '\\|');

/** Lets a long name go to a new line where a word of it starts: `priceBeforeTax`. */
export const breakable = (text) => text.replace(/([a-z0-9])([A-Z])/g, '$1<wbr>$2');

/** A long name of the code: it may go to a new line after each part, never in the middle of a word. */
export const cellName = (text) => {
  const safe = String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/\|/g, '&#124;')
    .replace(/[_./-]/g, (mark) => `${mark === '_' ? '&#95;' : mark}<wbr>`);
  return `<code>${breakable(safe)}</code>`;
};

export const table = (head, rows) =>
  [head, head.map(() => '---'), ...rows].map((row) => `| ${row.join(' | ')} |`).join('\n');

export { cellCode };

export const page = ({ title, description, order }, body) =>
  [
    '---',
    `title: ${JSON.stringify(title)}`,
    `description: ${JSON.stringify(description)}`,
    'generated: true',
    ...(order === undefined ? [] : ['sidebar:', `  order: ${order}`]),
    '---',
    '',
    body.trim(),
    '',
  ].join('\n');
