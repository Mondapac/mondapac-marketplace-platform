const MB = 1024 * 1024;

/** Sizes under 1 MB in KB, so a small file never reads "0.0 MB". */
export function sizeText(bytes: number): string {
  return bytes < MB
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / MB).toFixed(1)} MB`;
}
