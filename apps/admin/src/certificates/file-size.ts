import { isolate, numberFormat } from '@mondapac/ui/format';

const KB = 1024;
const MB = KB * KB;

/** "412 KB", "1.2 MB". Sizes under 1 MB in KB, so a small file never reads "0.0 MB". */
export function sizeText(bytes: number, locale: string): string {
  const text =
    bytes < MB
      ? `${numberFormat(locale, { maximumFractionDigits: 0 }).format(Math.max(1, Math.round(bytes / KB)))} KB`
      : `${numberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(bytes / MB)} MB`;
  return isolate(text, locale);
}
