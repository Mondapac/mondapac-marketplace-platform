'use client';

import { Banner } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import type { AreaSellerMove, AreaSellerMoves } from './types.ts';

/**
 * The sellers a change of one area moves (ADR-0060 decision 7: sellers follow their postcode), as
 * the Check of the area form and the archive dialog show them before the save: a count, the first
 * sellers by store name with where each goes, and the sellers of the area whose postcode is not
 * known yet (they keep the area). Areas are named by code; the list names at most what the API
 * sent and says how many more there are.
 */
export function SellerMovesList({
  sellers,
  action = 'save',
  areaNames = {},
}: {
  readonly sellers: AreaSellerMoves;
  /** What moves them: the form's save, or the archive. */
  readonly action?: 'save' | 'archive';
  /** English names of the other areas by code; a code without one is shown as it is. */
  readonly areaNames?: Readonly<Record<string, string>>;
}) {
  const t = useTranslations('serviceAreas.moves');
  const store = (name: string | null) =>
    name === null || name.trim() === '' ? t('unnamed') : name;
  const line = (move: AreaSellerMove) => {
    const other = move.otherArea ?? '';
    const values = { store: store(move.storeName), area: areaNames[other] ?? other };
    if (move.direction === 'in') return t(move.otherArea === null ? 'in-none' : 'in', values);
    return t(move.otherArea === null ? 'out-none' : 'out', values);
  };
  const moreMoves = sellers.moveCount - sellers.moves.length;
  const moreUnplaced = sellers.unplacedCount - sellers.unplaced.length;
  return (
    <div className="flex flex-col gap-3">
      {sellers.moveCount === 0 ? (
        <p className="m-0 text-sm">{t('none')}</p>
      ) : (
        <Banner tone="attention">
          <div className="flex flex-col gap-1">
            <span>
              {t(action === 'archive' ? 'count-archive' : 'count', { count: sellers.moveCount })}
            </span>
            <ul className="m-0 list-disc ps-5" aria-label={t('list-label')}>
              {sellers.moves.map((move) => (
                <li key={move.sellerId} dir="auto">
                  {line(move)}
                </li>
              ))}
            </ul>
            {moreMoves > 0 ? <span>{t('more-moves', { count: moreMoves })}</span> : null}
          </div>
        </Banner>
      )}
      {sellers.unplacedCount === 0 ? null : (
        <Banner tone="info">
          <div className="flex flex-col gap-1">
            <span>
              {t(action === 'archive' ? 'unplaced-archive' : 'unplaced', {
                count: sellers.unplacedCount,
              })}
            </span>
            <ul className="m-0 list-disc ps-5" aria-label={t('unplaced-label')}>
              {sellers.unplaced.map((seller) => (
                <li key={seller.sellerId}>
                  <bdi>{store(seller.storeName)}</bdi>
                </li>
              ))}
            </ul>
            {moreUnplaced > 0 ? <span>{t('more', { count: moreUnplaced })}</span> : null}
          </div>
        </Banner>
      )}
    </div>
  );
}
