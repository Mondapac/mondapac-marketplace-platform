import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Picture } from '../storefront/picture.tsx';
import type { TileView } from '../storefront/types.ts';
import { SwipeRow } from './swipe-row.tsx';

// The Tiles module (page editor PR 2.4): a row of picture tiles (up to twelve, swiping, with
// previous and next buttons and the next tile partly in view) or a fixed grid of up to four (two
// by two on a phone). Pictures are 4:5; a title takes at most two lines. A tile with no picture is
// a block of one of the site's palette colours with its title inside. The whole tile is one link.

function Tile({ tile }: { readonly tile: TileView }) {
  const inner = (
    <>
      <span className={`tile-pic tile-${tile.tone}`}>
        {tile.picture === undefined ? (
          <span className="tile-title tile-title-in" dir="auto">
            {tile.title}
          </span>
        ) : (
          // The title names the link, so the picture adds no second description of itself.
          <Picture src={tile.picture.src} set={tile.picture.set} alt="" loading="lazy" />
        )}
      </span>
      {tile.picture === undefined ? null : (
        <span className="tile-title" dir="auto">
          {tile.title}
        </span>
      )}
    </>
  );
  return (
    <li className="tiles-item">
      {tile.href.startsWith('/') ? (
        <Link href={tile.href}>{inner}</Link>
      ) : (
        <a href={tile.href} rel="noopener noreferrer">
          {inner}
        </a>
      )}
    </li>
  );
}

export function Tiles({
  view,
  tiles,
}: {
  readonly view: 'row' | 'grid';
  readonly tiles: readonly TileView[];
}) {
  const t = useTranslations('home');
  const list = (
    <ul className={view === 'grid' ? 'tiles tiles-grid' : 'tiles tiles-row'}>
      {tiles.map((tile, index) => (
        <Tile key={index} tile={tile} />
      ))}
    </ul>
  );
  return (
    <section className="tiles-section" aria-label={t('tiles')}>
      {view === 'grid' ? (
        list
      ) : (
        <SwipeRow label={t('tiles')} always>
          {list}
        </SwipeRow>
      )}
    </section>
  );
}
