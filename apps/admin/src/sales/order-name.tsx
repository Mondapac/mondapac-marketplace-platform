/** The key to open an order's page and to read its reference (the API decides again). */
export const ORDER_VIEW_PERMISSION = 'ordering.order.view';

/**
 * An order (or one seller's part of it) as people name it: the reference, or the caller's words with
 * the short id when the API gave none. The full id stays in the title; with `href` it is a link.
 */
export function OrderName({
  id,
  reference,
  fallback,
  href,
}: {
  readonly id: string;
  readonly reference: string | null;
  readonly fallback: string;
  readonly href?: string | undefined;
}) {
  const text = reference === null ? fallback : <bdi>{reference}</bdi>;
  return href === undefined ? (
    <span className="whitespace-nowrap" title={id}>
      {text}
    </span>
  ) : (
    <a className="whitespace-nowrap font-medium text-link underline" href={href} title={id}>
      {text}
    </a>
  );
}
