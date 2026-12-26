import { Icon } from '@mondapac/ui';

/** The round mark before a step: a tick once done, else its number. The text beside it says both. */
export function StepMark({
  label,
  done = false,
  current = false,
}: {
  /** The step's number in the page's digits; empty for something that is not a step. */
  readonly label: string;
  readonly done?: boolean;
  readonly current?: boolean;
}) {
  const colour = current
    ? 'border-accent bg-accent text-on-accent'
    : done
      ? 'border-success-bg bg-success-bg text-success-fg'
      : 'border-line-input bg-surface text-fg-secondary';
  return (
    <span
      aria-hidden="true"
      className={`flex size-7 shrink-0 items-center justify-center rounded-full border text-sm font-semibold ${colour}`}
    >
      {done && !current ? <Icon name="check" /> : label}
    </span>
  );
}
