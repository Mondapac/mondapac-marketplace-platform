// In a sentence that reads from right to left the browser turns "$18" into "18$" and "482 913" into
// "913 482". Each amount, share, measure and grouped code of such a page gets a frame that keeps its
// order. So does an address ("/club"), and a code ("MP-7K3D-9QXA") or a short English name in
// brackets, which must not break over two lines.

const PIECES = [
  /(?<![\w$.])(?:(?:[-−] ?)?\$\d[\d,]*(?:\.\d+)?|\d+(?:\.\d+)?%|\d{3} \d{3})(?!\w)/,
  /(?<![\w$.])\d[\d.,]* (?:kg|g|ml|L|mm|cm|km|KB|MB|GB)\b/,
  /(?<![\w$.])\d+ × \d+\b/,
  /(?<![\w/.])\/[a-z][\w/-]*/,
  /\b(?=[A-Z-]*\d)[A-Z\d]+(?:-[A-Z\d]+)+\b/,
  /\([A-Za-z][\w' -]{0,18}\)/,
];
const NUMBERS = new RegExp(PIECES.map((piece) => piece.source).join('|'), 'g');
const SHORT_CODE = /<code dir="auto">(?=[^<]{1,16}<)/g;
const CONTENT = /<main\b[^>]*\sdir="rtl"[\s\S]*<\/main>/;

/**
 * The HTML of a page with the frames, and with a mark on each short code, which must not break.
 * A page that reads from left to right stays as it was.
 */
export const keepNumbers = (html) =>
  html.replace(CONTENT, (main) =>
    main
      .replace(SHORT_CODE, '<code class="mp-short" dir="auto">')
      .split(/(<(script|style|code)\b[\s\S]*?<\/\2>|<[^>]*>)/)
      // Three parts a time: text, the tag (or a whole script, style or code), and the name of it.
      .map((part, index) => {
        if (index % 3 === 2) return '';
        return index % 3 === 1 ? part : part.replace(NUMBERS, '<bdi dir="ltr">$&</bdi>');
      })
      .join(''),
  );

// A label in the menu, the table of contents or the previous and next links takes its direction
// from its first letter, because an English title may stand there. A Persian label that begins with
// an English name ("Mondapac چیست") starts with an invisible right-to-left mark, so it stays Persian.
const LABEL = /(<span\b[^>]*>\s*)([^<]*)/g;
const LATIN_FIRST = /^[^\p{L}]*\p{Script=Latin}/u;

export const keepLabels = (html) =>
  /<html\b[^>]*\sdir="rtl"/.test(html)
    ? html.replace(LABEL, (all, tag, text) =>
        LATIN_FIRST.test(text) && /\p{Script=Arabic}/u.test(text) ? `${tag}\u200f${text}` : all,
      )
    : html;
