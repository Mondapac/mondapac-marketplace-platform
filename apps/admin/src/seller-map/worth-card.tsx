import { useTranslations } from 'next-intl';
import { useDistance } from './distance.ts';
import { ROW_LINK, SideCard } from './side-cards.tsx';
import type { Distances } from './types.ts';
import type { WorthLine } from './worth.ts';

/** Up to three things to look at, each with the button that goes there. */
export function WorthCard({
  lines,
  place,
  postcodeLabel,
  distances,
  activity,
  waitingHref,
  onShow,
  onCoverage,
}: {
  readonly lines: readonly WorthLine[];
  /** The name of the level. */
  readonly place: string;
  readonly postcodeLabel: string;
  readonly distances: Distances;
  /** The chosen business activity; null: any. */
  readonly activity: string | null;
  /** The sellers of the last line, in the Sellers list. */
  readonly waitingHref: string;
  readonly onShow: (target: Extract<WorthLine, { kind: 'quiet' }>['target']) => void;
  readonly onCoverage: () => void;
}) {
  const t = useTranslations('analytics.seller-map');
  const distance = useDistance();
  if (lines.length === 0) return null;
  const button = `${ROW_LINK} text-start`;
  return (
    <SideCard title={t('worth.title')}>
      <ul className="text-sm">
        {lines.map((line) => (
          <li key={line.kind} className="border-b border-line py-2 last:border-b-0">
            <p className="text-fg">
              {line.kind === 'quiet'
                ? t('worth.quiet', {
                    count: line.count,
                    place:
                      'postcode' in line.target
                        ? t('postcode-title', {
                            label: postcodeLabel.toLowerCase(),
                            postcode: line.name,
                          })
                        : line.name,
                  })
                : line.kind === 'far'
                  ? t(activity === null ? 'worth.far' : 'worth.far-activity', {
                      count: line.count,
                      label: postcodeLabel.toLowerCase(),
                      distance: distance(distances.far, distances.unit),
                      ...(activity === null ? {} : { activity }),
                    })
                  : t('worth.waiting', { count: line.count, place })}
            </p>
            {line.kind === 'waiting' ? (
              <a className={ROW_LINK} href={waitingHref}>
                {t('worth.open-waiting')}
              </a>
            ) : (
              <button
                type="button"
                className={button}
                onClick={() => (line.kind === 'quiet' ? onShow(line.target) : onCoverage())}
              >
                {line.kind === 'quiet' ? t('worth.show') : t('worth.open-coverage')}
              </button>
            )}
          </li>
        ))}
      </ul>
    </SideCard>
  );
}
