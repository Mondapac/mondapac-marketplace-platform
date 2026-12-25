/** use-intl's own message formatter, under the name that panel-messages.ts gives it. */
declare module 'use-intl-format-message' {
  interface Formatters {
    getNumberFormat(
      locale?: Intl.LocalesArgument,
      options?: Intl.NumberFormatOptions,
    ): { format(value: number): string };
    getDateTimeFormat(
      locale?: Intl.LocalesArgument,
      options?: Intl.DateTimeFormatOptions,
    ): Intl.DateTimeFormat;
  }
  function formatMessage(
    key: string,
    message: unknown,
    values: Record<string, unknown> | undefined,
    options: { readonly formatters: Formatters; readonly locale: string },
  ): unknown;
  namespace formatMessage {
    let raw: boolean;
  }
  export default formatMessage;
}
