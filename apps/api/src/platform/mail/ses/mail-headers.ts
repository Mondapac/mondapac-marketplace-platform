// What may stand in a header of a mail that is sent through Amazon SES. Everything else is refused
// before a request leaves, so no value can add a second recipient or a header.

/** One plain address: no quotes, comma, semicolon, angle bracket or space; ASCII only. */
const ADDRESS =
  /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])$/;

export const isPlainAddress = (value: string): boolean => {
  const at = value.lastIndexOf('@');
  return value.length <= 254 && at > 0 && at <= 64 && ADDRESS.test(value);
};

/** Printable ASCII without a line break, within the length Amazon SES takes for a header's value. */
const HEADER_VALUE = /^[\x20-\x7E]{1,870}$/;
export const isHeaderValue = (value: string): boolean => HEADER_VALUE.test(value);

const PRINTABLE_ASCII = /^[\x20-\x7E]*$/;
/** RFC 2047: one encoded word holds at most 75 characters, 45 bytes of text in base64. */
const WORD_BYTES = 45;

/** The words of a text that is not plain ASCII, split between characters. */
function encodedWords(text: string): string {
  const words: string[] = [];
  let part = '';
  for (const character of text) {
    if (Buffer.byteLength(part + character, 'utf8') > WORD_BYTES) {
      words.push(part);
      part = '';
    }
    part += character;
  }
  words.push(part);
  return words
    .map((word) => `=?UTF-8?B?${Buffer.from(word, 'utf8').toString('base64')}?=`)
    .join(' ');
}

/** `"Name" <address>`; null when the name holds a control character or the address is not plain. */
export function senderHeader(name: string, address: string): string | null {
  if (!isPlainAddress(address) || /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(name)) {
    return null;
  }
  if (name.trim() === '') return address;
  const shown = PRINTABLE_ASCII.test(name)
    ? `"${name.replace(/["\\]/g, '\\$&')}"`
    : encodedWords(name);
  return `${shown} <${address}>`;
}
