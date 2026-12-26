import { slotWords } from './text-types.ts';

/** Words as they are written, with `{orderNumber}` as "order number" in square brackets. */
export function SlotText({ text }: { readonly text: string }) {
  return (
    <bdi className="wrap-anywhere">
      {text.split(/(\{\w+\})/u).map((piece, at) =>
        at % 2 === 0 ? (
          piece
        ) : (
          <span key={at} className="text-fg-muted">
            [{slotWords(piece.slice(1, -1))}]
          </span>
        ),
      )}
    </bdi>
  );
}
