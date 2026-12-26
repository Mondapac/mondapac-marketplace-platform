// Reads a documented .env.example: every `NAME=value` (or `# NAME=value` for an optional one) takes
// the comment lines above it as its description.

const VARIABLE = /^(#\s?)?([A-Z][A-Z0-9_]*)=(.*)$/;

/** @returns {{ name: string, example: string, optional: boolean, description: string }[]} */
export function readEnvExample(text) {
  const found = [];
  let comment = [];
  let shared = [];
  for (const line of text.split(/\r?\n/)) {
    const variable = VARIABLE.exec(line);
    if (variable) {
      // Lines that follow each other without a comment between them share the comment above.
      if (comment.length > 0) shared = comment;
      found.push({
        name: variable[2],
        example: variable[3].trim(),
        optional: variable[1] !== undefined,
        description: shared.join(' ').trim(),
      });
      comment = [];
    } else if (line.startsWith('#')) {
      comment.push(line.replace(/^#\s?/, '').trim());
    } else if (line.trim() === '') {
      comment = [];
      shared = [];
    }
  }
  return found;
}
