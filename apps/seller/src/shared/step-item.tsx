import { formatCount, Icon } from '@mondapac/ui';
import type { ReactNode, Ref } from 'react';

export type StepItemState = 'done' | 'todo' | 'waiting' | 'unknown';

const BADGE: Record<StepItemState, string> = {
  done: 'bg-success-bg text-success-fg',
  todo: 'bg-muted text-fg',
  waiting: 'bg-muted text-fg-muted',
  unknown: 'bg-muted text-fg-muted',
};

/** One numbered step of a list of things to do: a tick once done, its line and its button. */
export function StepItem({
  id,
  titleId,
  titleRef,
  state,
  stateLabel,
  index,
  locale,
  title,
  text,
  details,
  children,
}: {
  readonly id: string;
  /** The buttons' names are short: `aria-describedby` this title says what each is about. */
  readonly titleId: string;
  readonly titleRef?: Ref<HTMLHeadingElement>;
  readonly state: StepItemState;
  /** The state in words, for screen readers. */
  readonly stateLabel: string;
  readonly index: number;
  readonly locale: string;
  readonly title: string;
  readonly text: string;
  /** More under the line. */
  readonly details?: ReactNode;
  /** The step's button. */
  readonly children?: ReactNode;
}) {
  return (
    <li
      data-step={id}
      data-state={state}
      className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between sm:gap-6"
    >
      <div className="flex min-w-0 gap-3">
        <span
          aria-hidden="true"
          className={`flex size-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${BADGE[state]}`}
        >
          {state === 'done' ? <Icon name="check" /> : formatCount(index + 1, false, locale)}
        </span>
        <div className="flex min-w-0 flex-col gap-0.5">
          <h3 ref={titleRef} tabIndex={-1} id={titleId} className="break-words font-medium text-fg">
            {title}
            <span className="sr-only">{`, ${stateLabel}`}</span>
          </h3>
          <p className="break-words text-sm text-fg-muted">{text}</p>
          {details}
        </div>
      </div>
      {children}
    </li>
  );
}
