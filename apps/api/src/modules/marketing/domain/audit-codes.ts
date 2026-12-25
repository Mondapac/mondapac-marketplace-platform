/** `NEW_BUYERS` as an audit enum code: `new-buyers` (audit enums are lower-case). */
export type AuditCode<S extends string> = S extends `${infer A}_${infer B}`
  ? `${Lowercase<A>}-${AuditCode<B>}`
  : Lowercase<S>;
export const auditCode = <S extends string>(value: S): AuditCode<S> =>
  value.toLowerCase().replaceAll('_', '-') as AuditCode<S>;
export const codesOf = <const L extends readonly string[]>(
  values: L,
): { [K in keyof L]: AuditCode<L[K] & string> } => values.map(auditCode) as never;
