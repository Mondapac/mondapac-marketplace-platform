import { describePlaceholders, shapeOf, type MessageShape } from './icu';

/**
 * The translator's note of one English message, for the Notes column of the XLSX file (language
 * module design 6.1): what to keep as it is, which plural forms to write, which select words stay,
 * which tags to keep. It is built from the full ICU parse of the message, so a word inside a plural
 * or select branch is never taken for a placeholder (the 5 Dec draft file listed `{You}` for a
 * nested plural; that was a bug of the first, regex-based script). A message that does not parse
 * gets no note. The parts are separated by ` · `.
 */
export function translatorNote(english: string): string {
  let shape: MessageShape;
  try {
    shape = shapeOf(english);
  } catch {
    return '';
  }
  const parts: string[] = [];
  if (shape.plurals.length > 0) parts.push('Plural: give every form of your language');
  for (const select of shape.selects) {
    parts.push(
      `Select {${select.name}}: keep the words ${select.branches.join(', ')}; translate only what follows each`,
    );
  }
  const names = [...new Set(describePlaceholders(english).map((note) => note.name))];
  if (names.length > 0) parts.push(`Keep as is: ${names.map((name) => `{${name}}`).join(', ')}`);
  const tags = [...new Set(shape.tags)];
  if (tags.length > 0)
    parts.push(`Keep tags: ${tags.map((tag) => `<${tag}>…</${tag}>`).join(', ')}`);
  return parts.join(' · ');
}
