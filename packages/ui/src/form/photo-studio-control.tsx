import { Badge } from './badge.tsx';

export type PhotoStudioStateName =
  'none' | 'processing' | 'studio' | 'original-used' | 'unavailable';

export type PhotoStudioChoiceName = 'studio' | 'original';

export interface PhotoStudioControlProps {
  /** What the studio did for the photo. `none` renders nothing (studio off, or an older photo). */
  readonly state: PhotoStudioStateName;
  /** The version the shop shows. */
  readonly choice: PhotoStudioChoiceName;
  /** Quality warnings of the photo (`small`, `blurry`, ...), each with its text in `labels.flags`. */
  readonly flags: readonly string[];
  /** The Original and the studio version of the photo, as small pictures. */
  readonly originalSrc: string;
  readonly studioSrc: string;
  /** All texts come from the panel's own messages. */
  readonly labels: {
    readonly processing: string;
    readonly studio: string;
    readonly originalUsed: string;
    readonly unavailable: string;
    /** The name of the before and after choice. */
    readonly group: string;
    readonly original: string;
    readonly studioVersion: string;
    readonly flags: Readonly<Record<string, string>>;
  };
  /** True while a choice is being saved. */
  readonly busy?: boolean;
  /** When true the versions are shown but cannot be chosen (a reader without the edit key). */
  readonly readOnly?: boolean;
  readonly onChoose: (choice: PhotoStudioChoiceName) => void;
}

const STATUS_TONE = {
  processing: 'info',
  studio: 'success',
  'original-used': 'neutral',
  unavailable: 'attention',
} as const;

/**
 * The photo studio's part of a photo tile (photo studio 1d): a status label, the before and after
 * pictures as a choice of what the shop shows, and the quality warnings. The status always says
 * itself in words; the chosen picture is marked by a border and by `aria-checked`.
 */
export function PhotoStudioControl({
  state,
  choice,
  flags,
  originalSrc,
  studioSrc,
  labels,
  busy = false,
  readOnly = false,
  onChoose,
}: PhotoStudioControlProps) {
  if (state === 'none') return null;
  const statusText = {
    processing: labels.processing,
    studio: labels.studio,
    'original-used': labels.originalUsed,
    unavailable: labels.unavailable,
  }[state];
  const ready = state === 'studio' || state === 'original-used';
  const options = [
    { value: 'original', text: labels.original, src: originalSrc },
    { value: 'studio', text: labels.studioVersion, src: studioSrc },
  ] as const;
  return (
    <div className="flex flex-col gap-2">
      <div className="min-w-0 [&_span]:whitespace-normal">
        <Badge tone={STATUS_TONE[state]}>{statusText}</Badge>
      </div>
      {ready ? (
        <div role="radiogroup" aria-label={labels.group} className="grid grid-cols-2 gap-2">
          {options.map((option) => {
            const checked = choice === option.value;
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={checked}
                disabled={busy || readOnly}
                onClick={() => {
                  if (!checked) onChoose(option.value);
                }}
                className={`flex min-w-0 flex-col gap-1 rounded-md border p-1 text-start text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus ${
                  checked ? 'border-2 border-accent' : 'border-line'
                } ${busy || readOnly ? 'cursor-default' : 'cursor-pointer hover:bg-muted'}`}
              >
                <img
                  src={option.src}
                  alt=""
                  loading="lazy"
                  className="aspect-square w-full rounded-sm bg-muted object-contain"
                />
                <span className={checked ? 'font-medium text-fg' : 'text-fg-muted'}>
                  {option.text}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}
      {flags.length > 0 ? (
        <ul className="flex min-w-0 flex-wrap gap-1 [&_span]:whitespace-normal">
          {flags.map((flag) => (
            <li key={flag}>
              <Badge tone="attention">{labels.flags[flag] ?? flag}</Badge>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
