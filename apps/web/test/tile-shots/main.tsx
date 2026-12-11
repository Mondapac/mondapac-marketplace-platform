import { createRoot } from 'react-dom/client';
import '../../app/globals.css';
import { CardPhoto } from '../../src/home/card-photo.tsx';
import { CategoryArt } from '../../src/icons/category-icon.tsx';
import type { PhotoSet } from '../../src/storefront/photos.ts';

// Photo studio 3j screenshots: product tiles with a studio photo, with the Market's studio
// background on (?bg=FAF7F2, set on <html> the way the layout does) and off.
const bg = new URLSearchParams(location.search).get('bg');
if (bg !== null) {
  document.documentElement.setAttribute('data-tile-bg', '');
  document.documentElement.style.setProperty('--sf-tile-bg', `#${bg}`);
}
const set = (src: string): PhotoSet => ({
  largest: src,
  srcSet: `${src} 800w`,
  width: 800,
  height: 800,
  sources: [],
});
const tiles: { name: string; photo: string | null }[] = [
  { name: 'Durum wheat spaghetti 500 g', photo: '/photo/studio' },
  { name: 'Extra virgin olive oil 1 L', photo: '/photo/studio' },
  { name: 'Plain flour 2 kg (no photo yet)', photo: null },
  { name: 'Basmati rice 5 kg', photo: '/photo/studio' },
];
createRoot(document.getElementById('root')!).render(
  <main
    style={{
      display: 'grid',
      gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))',
      gap: 16,
      maxInlineSize: 760,
      margin: '16px auto',
      padding: '0 16px',
    }}
  >
    {tiles.map((t) => (
      <article className="pc" key={t.name}>
        <div className="tile">
          {t.photo === null ? (
            <CategoryArt code="pantry" />
          ) : (
            <CardPhoto src={t.photo} category="pantry" set={set(t.photo)} />
          )}
        </div>
        <h3 className="nm">{t.name}</h3>
      </article>
    ))}
  </main>,
);
