// Reads a documented .env.example: every `NAME=value` (or `# NAME=value` for an optional one) takes
// the comment lines above it as its description.

// A commented value holds no space outside a <placeholder>: "# NAME=true. It is ..." is a sentence of the comment.
const VARIABLE = /^(?:([A-Z][A-Z0-9_]*)=(.*)|#\s?([A-Z][A-Z0-9_]*)=((?:<[^>]*>|[^\s<])*)\s*)$/;

const sentence = (text) => text.charAt(0).toUpperCase() + text.slice(1);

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
      const optional = variable[3] !== undefined;
      const description = shared.join(' ').trim();
      found.push({
        name: variable[1] ?? variable[3],
        example: (variable[2] ?? variable[4]).trim(),
        optional,
        // The list says "Optional" itself.
        description: optional
          ? sentence(description.replace(/^optional[.,:;]?\s+/i, ''))
          : description,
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
