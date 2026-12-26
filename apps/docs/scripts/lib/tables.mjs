// Prepares the tables of a finished page for the styles: a class for the kind of table, and on each
// cell the name of its column, which a narrow page shows beside the value (src/styles/docs.css).

const textOf = (html) =>
  html
    .replace(/<[^>]*>/g, '')
    .replace(/"/g, '&quot;')
    .replace(/\s+/g, ' ')
    .trim();

/** `names` = a code name and its meaning; `wide` = three or more columns; `plain` = the rest. */
function kindOf(heads, body) {
  if (heads.length > 2) return 'wide';
  return /<tr[^>]*>\s*<td[^>]*><code/.test(body) ? 'names' : 'plain';
}

/** Room for the code names of the first column, so that a short one never breaks. */
function nameRoom(body) {
  const names = [...body.matchAll(/<tr[^>]*>\s*<td[^>]*><code[^>]*>([\s\S]*?)<\/code>/g)];
  const longest = Math.max(0, ...names.map(([, name]) => textOf(name).length));
  return longest === 0 ? '' : ` style="--mp-name:${Math.min(longest, 22)}"`;
}

const TABLE = /<table>(\s*<thead>[\s\S]*?<\/thead>)([\s\S]*?)<\/table>/g;

/** The roles keep it a table for a screen reader when a narrow page shows the rows as blocks. */
export function labelTables(html) {
  return html.replace(TABLE, (_table, head, body) => {
    const heads = [...head.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/g)].map(([, text]) =>
      textOf(text),
    );
    const kind = kindOf(heads, body);
    const rows = body
      .replace(/<tbody>/g, '<tbody role="rowgroup">')
      .replace(/<tr>([\s\S]*?)<\/tr>/g, (_row, cells) => {
        let column = 0;
        const labelled = cells.replace(/<td\b/g, () => {
          const role = column === 0 && kind !== 'plain' ? 'rowheader' : 'cell';
          return `<td role="${role}" data-label="${heads[column++] ?? ''}"`;
        });
        return `<tr role="row">${labelled}</tr>`;
      });
    const top = head
      .replace('<thead>', '<thead role="rowgroup">')
      .replace(/<tr>/g, '<tr role="row">')
      .replace(/<th\b/g, '<th role="columnheader"');
    const room = kind === 'wide' ? nameRoom(body) : '';
    return `<table role="table" class="mp-table-${kind}"${room}>${top}${rows}</table>`;
  });
}
