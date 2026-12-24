export interface BridgeItem {
  readonly id: string;
  readonly label: string;
  readonly hint: string | null;
  /** The figure the bar is drawn from; its sign picks the side. */
  readonly value: number;
  /** The signed figure as shown. */
  readonly display: string;
}

/**
 * The amounts a result is made of, as bars from one shared zero line: gains to the right, costs to
 * the left, all on one scale. A list of text first: the signed figure is always printed, so the
 * side and the colour of a bar are never the only sign of it.
 */
export function ResultBridge({
  label,
  items,
  total,
  note = null,
}: {
  readonly label: string;
  readonly items: readonly BridgeItem[];
  readonly total: { readonly label: string; readonly display: string };
  /** What is left out of the result, under it. */
  readonly note?: string | null;
}) {
  const values = items.map((item) => item.value).filter(Number.isFinite);
  const cost = Math.max(0, ...values.map((value) => -value));
  const gain = Math.max(0, ...values);
  const whole = cost + gain;
  const share = (value: number) => (whole > 0 ? (value / whole) * 100 : 0);
  const zero = share(cost);
  return (
    <div className="flex flex-1 flex-col justify-between gap-4">
      <ul aria-label={label} className="flex flex-col gap-4">
        {items.map((item) => {
          const size = Number.isFinite(item.value) ? share(Math.abs(item.value)) : 0;
          const negative = item.value < 0;
          return (
            <li key={item.id} className="flex flex-col gap-1">
              <span className="flex items-baseline justify-between gap-3 text-sm">
                <span className="min-w-0 break-words text-fg">{item.label}</span>
                <span className="shrink-0 font-medium tabular-nums text-fg">{item.display}</span>
              </span>
              {item.hint === null ? null : (
                <span className="text-xs text-fg-muted">{item.hint}</span>
              )}
              <span aria-hidden="true" className="relative block h-2 w-full">
                <span
                  className="absolute -inset-y-1 w-px bg-chart-compare"
                  style={{ insetInlineStart: `${zero}%` }}
                />
                <span
                  data-bridge-bar={negative ? 'cost' : 'gain'}
                  className={`absolute inset-y-0 min-w-0.5 ${
                    negative ? 'rounded-s-sm bg-chart-cat-5' : 'rounded-e-sm bg-chart-series'
                  }`}
                  style={
                    negative
                      ? { insetInlineEnd: `${100 - zero}%`, width: `${size}%` }
                      : { insetInlineStart: `${zero}%`, width: `${size}%` }
                  }
                />
              </span>
            </li>
          );
        })}
      </ul>
      <p className="flex items-baseline justify-between gap-3 border-t border-line pt-3 text-sm font-semibold text-fg">
        <span>{total.label}</span>
        <span className="tabular-nums">{total.display}</span>
      </p>
      {note === null ? null : <p className="text-xs text-fg-muted">{note}</p>}
    </div>
  );
}
