// Whether the file has what a step sent, asked after an answer was lost on the way. The server
// tidies a value before it keeps it, so both sides are compared in one loose form: at worst the
// seller is asked to reload, or a save that arrived is sent again.

const loose = (value: string) => value.normalize('NFKC').replace(/\s+/gu, ' ').trim();

export const sameText = (typed: string, kept: string | null): boolean =>
  loose(typed) === loose(kept ?? '');

/** A business number, whatever stands between its characters. */
export const sameNumber = (typed: string, kept: string | null): boolean => {
  const bare = (value: string) => loose(value).replace(/[^\p{L}\p{N}]/gu, '');
  return bare(typed).toUpperCase() === bare(kept ?? '').toUpperCase();
};

/** A phone number by its digits. */
export const samePhone = (typed: string, kept: string | null): boolean => {
  const digits = (value: string) => loose(value).replace(/\D/gu, '');
  return digits(typed) === digits(kept ?? '');
};

/** An address by its fields; an empty one is one the file leaves out. */
export function sameAddress(
  typed: Readonly<Record<string, string>>,
  kept: Readonly<Record<string, string>> | null,
): boolean {
  return [...new Set([...Object.keys(typed), ...Object.keys(kept ?? {})])].every((key) =>
    sameText(typed[key] ?? '', kept?.[key] ?? null),
  );
}
