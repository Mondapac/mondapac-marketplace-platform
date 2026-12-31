import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { SAMPLE_SELLER_ART } from '../icons/seller-art.tsx';
import { LogoPicture } from '../seller/store-picture.tsx';
import { formatMoney } from '../format/money.ts';
import { Icon } from '../icons/icon.tsx';
import { CategoryArt } from '../icons/category-icon.tsx';
import type {
  Category,
  HomeSection,
  PromoBanner,
  HomeSeller,
  ShelfCard,
} from '../storefront/types.ts';
import { MyMembership } from '../account/club/my-membership.tsx';
import { ArrowRow } from '../slider/arrow-row.tsx';
import { HeroSlider } from '../slider/hero-slider.tsx';
import { CardsSlider } from '../slider/cards-slider.tsx';
import { SliderByDevice } from '../slider/slider-by-device.tsx';
import { Slider } from '../slider/slider.tsx';
import { HomeSearch } from './home-search.tsx';
import { LayoutSections } from './layout-sections.tsx';
import type { LayoutSection } from '../storefront/page-layout.ts';
import { ProductCard } from './product-card.tsx';
import { PromoPicture } from './promo-picture.tsx';
import { Tiles } from './tiles.tsx';
import { Picture } from '../storefront/picture.tsx';
import { SectionFailed } from './section-failed.tsx';
import { AnyShowcase } from './personal-showcase.tsx';
import { BlockTracker } from './block-tracker.tsx';
import { ShowcaseTracker } from './showcase-tracker.tsx';
import { PlanCalculator } from '../plans/plan-calculator.tsx';
import { PlanCards } from '../plans/plan-cards.tsx';
import { PlanComparison } from '../plans/plan-comparison.tsx';
import { InfoFaqSection, InfoSectionView } from '../info/info-page.tsx';
import type { BrandHeader as BrandHeaderView, StripItem } from '../storefront/info-page-source.ts';
import type { IconName } from '../icons/icon-paths.tsx';

/** The home page middle, in the order the content layout gives (admin-editable later). */
export function HomeSections({
  sections,
  categories,
  sellers,
  heading,
  layout,
}: {
  readonly sections: readonly HomeSection[];
  /** The page's sections and columns; absent: the sections are drawn one after another. */
  readonly layout?: readonly LayoutSection[] | undefined;
  readonly categories: readonly Category[];
  readonly sellers: readonly HomeSeller[];
  /** A landing page's own title: it has its own h1 and no home search box. */
  readonly heading?: string;
}) {
  const t = useTranslations('home');
  return (
    <>
      {heading === undefined ? (
        <>
          <h1 className="sr-only">{t('title')}</h1>
          <HomeSearch />
        </>
      ) : (
        <h1>
          <bdi>{heading}</bdi>
        </h1>
      )}
      <LayoutOrList sections={sections} layout={layout} categories={categories} sellers={sellers} />
    </>
  );
}

/** A page's sections in the layout's sections and columns, or one after another when it has none. */
export function LayoutOrList({
  layout,
  sections,
  categories,
  sellers,
}: {
  readonly sections: readonly HomeSection[];
  readonly layout?: readonly LayoutSection[] | undefined;
  readonly categories: readonly Category[];
  readonly sellers: readonly HomeSeller[];
}) {
  if (layout === undefined || layout.length === 0) {
    return <SectionList sections={sections} categories={categories} sellers={sellers} />;
  }
  return (
    <LayoutSections
      layout={layout}
      sections={sections}
      draw={(drawn) => <SectionList sections={drawn} categories={categories} sellers={sellers} />}
    />
  );
}

/**
 * The sections of a layout, one after another in its order: the home page's, a landing page's, and
 * a slot of any other page (category, search, cart ...).
 */
export function SectionList({
  sections,
  categories,
  sellers,
}: {
  readonly sections: readonly HomeSection[];
  readonly categories: readonly Category[];
  readonly sellers: readonly HomeSeller[];
}) {
  const t = useTranslations('home');
  const tInfo = useTranslations('info-page');
  // The page's one h1 is hidden: the slides and the promos below it are all h2 headings.
  return sections.map((section, index) => {
    const drawn = drawSection(section, index);
    // A module of a public page is counted when shown and clicked; a preview carries no `block`.
    return section.block === undefined ? (
      drawn
    ) : (
      <BlockTracker
        key={index}
        pageId={section.block.pageId}
        placementId={section.block.placementId}
      >
        {drawn}
      </BlockTracker>
    );
  });

  function drawSection(section: HomeSection, index: number) {
    switch (section.kind) {
      case 'hero':
        return <Slider key={index} set={section.set} label={t('featured')} />;
      case 'slider':
        // Slides are counted only on a public page, which carries `block`; never in a preview.
        // A copy hidden by the screen width is not in view, so it counts nothing.
        return (
          <SliderByDevice
            key={index}
            slider={section.slider}
            draw={(slider, first) =>
              slider.view === 'cards' ? (
                <CardsSlider slider={slider} track={section.block !== undefined} />
              ) : (
                <HeroSlider
                  slider={slider}
                  first={first && section.first === true}
                  track={section.block !== undefined}
                />
              )
            }
          />
        );
      case 'promos':
        return <Promos key={index} banners={section.banners} />;
      case 'categories':
        return (
          <CategoryStrip key={index} categories={categories} tiles={section.shape === 'tile'} />
        );
      case 'sellers':
        return <Sellers key={index} title={section.title} href={section.href} sellers={sellers} />;
      case 'showcase':
        return (
          <ShowcaseTracker
            key={index}
            showcaseId={section.view.id}
            fromFallback={section.view.fromFallback === true}
          >
            <AnyShowcase view={section.view} />
          </ShowcaseTracker>
        );
      case 'strip':
        return <InfoStrip key={index} items={section.items} grid={section.view === 'grid'} />;
      case 'tiles':
        return <Tiles key={index} view={section.view} tiles={section.tiles} />;
      case 'text':
        return (
          <article key={index} className="state policy info-page home-text">
            <InfoSectionView section={section.section} />
          </article>
        );
      case 'faq':
        return (
          <article
            key={index}
            className={`state policy info-page home-text${section.columns === 2 ? ' faq-two' : ''}`}
          >
            <InfoFaqSection faq={section.faq} faqLabel={tInfo('faq')} />
          </article>
        );
      case 'plan-cards':
        return <PlanCards key={index} section={section} />;
      case 'plan-comparison':
        return <PlanComparison key={index} section={section} />;
      case 'plan-calculator':
        return <PlanCalculator key={index} section={section} />;
      case 'my-membership':
        return <MyMembership key={index} section={section} />;
      case 'brand':
        return <BrandHeader key={index} header={section.header} />;
      case 'failed':
        return <SectionFailed key={index} title={section.title} href={section.href} />;
      case 'products':
        return (
          <Products
            key={index}
            title={section.title}
            href={section.href}
            products={section.products}
          />
        );
    }
  }
}

const STRIP_ICON: Readonly<Record<StripItem['icon'], IconName>> = {
  delivery: 'truck',
  tax: 'receipt',
  certified: 'seal',
  support: 'chat',
  returns: 'repeat',
  local: 'store',
};

/** The benefits strip: an icon and a line each, the admin's words or the site's own wording. */
function InfoStrip({
  items,
  grid,
}: {
  readonly items: readonly StripItem[];
  readonly grid: boolean;
}) {
  const t = useTranslations('home');
  return (
    <section className={grid ? 'strip strip-grid' : 'strip'} aria-label={t('benefits')}>
      <ul>
        {items.map((item) => {
          const label = item.text ?? t(`strip.${item.icon}`);
          return (
            <li key={item.icon + (item.text ?? '')}>
              <Icon name={STRIP_ICON[item.icon]} />
              {item.href === undefined ? (
                <span dir="auto">{label}</span>
              ) : item.href.startsWith('/') ? (
                <Link href={item.href} dir="auto">
                  {label}
                </Link>
              ) : (
                <a href={item.href} rel="noopener noreferrer" dir="auto">
                  {label}
                </a>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The top of a brand page: the brand's name as the page's heading text, its picture and a line. */
function BrandHeader({ header }: { readonly header: BrandHeaderView }) {
  return (
    <section
      className={header.backdrop === undefined ? 'brand-header' : 'brand-header has-backdrop'}
    >
      {header.backdrop === undefined ? null : (
        <div className="brand-backdrop">
          <Picture src={header.backdrop.src} set={header.backdrop.set} alt="" loading="lazy" />
        </div>
      )}
      {header.logo === undefined ? null : (
        <img src={header.logo.src} alt={header.logo.alt} width={96} height={96} />
      )}
      <div>
        <h2 dir="auto">{header.name}</h2>
        {header.description === undefined ? null : <p dir="auto">{header.description}</p>}
      </div>
    </section>
  );
}

function Promos({ banners }: { readonly banners: readonly PromoBanner[] }) {
  const t = useTranslations('home');
  if (banners.length === 0) return null;
  return (
    <section className="promos" aria-label={t('promotions')}>
      {banners.map((banner) => {
        const Heading = 'h2';
        const arrange = banner.arrange;
        const classes = [
          'promo',
          banner.variant,
          banner.picture === undefined ? null : 'has-pic',
          arrange === undefined
            ? null
            : `promo-${arrange.text} promo-${arrange.align} promo-h-${arrange.height}`,
        ];
        return (
          <div key={banner.id} className={classes.filter(Boolean).join(' ')}>
            {banner.picture === undefined ? (
              <div className={`pimgs ${banner.variant}`} aria-hidden="true">
                {banner.images.map((src, i) => (
                  <img key={src} className={`i${i}`} src={src} alt="" />
                ))}
              </div>
            ) : (
              <PromoPicture picture={banner.picture} />
            )}
            <Heading>
              <bdi>{banner.title}</bdi>
            </Heading>
            <p>
              <bdi>{banner.body}</bdi>
            </p>
            {banner.action ? (
              <Link
                className={banner.variant === 'primary' ? 'btn' : 'btn alt'}
                href={banner.action.href}
              >
                {banner.action.label}
              </Link>
            ) : null}
          </div>
        );
      })}
    </section>
  );
}

function CategoryStrip({
  categories,
  tiles = false,
}: {
  readonly categories: readonly Category[];
  readonly tiles?: boolean;
}) {
  const t = useTranslations('home');
  if (categories.length === 0) return null;
  return (
    <section aria-label={t('categories')}>
      <ArrowRow
        previous={t('swipe-previous')}
        next={t('swipe-next')}
        className={tiles ? 'cats cats-tiles' : 'cats'}
        list={false}
      >
        {categories.map((c) => (
          <Link key={c.code} href={`/c/${c.code}`}>
            <span className="c">
              {c.picture === undefined ? (
                <CategoryArt code={c.code} />
              ) : (
                <img src={c.picture} alt="" loading="lazy" decoding="async" />
              )}
            </span>
            {c.shortName}
          </Link>
        ))}
      </ArrowRow>
    </section>
  );
}

function SectionHead({ title, href }: { readonly title: string; readonly href: string }) {
  const t = useTranslations('home');
  return (
    <div className="sech">
      <h2>{title}</h2>
      <Link href={href} aria-label={t('show-all-of', { title })}>
        {t('show-all')}
        <Icon name="chevr" />
      </Link>
    </div>
  );
}

function Sellers({
  title,
  href,
  sellers,
}: {
  readonly title: string;
  readonly href: string;
  readonly sellers: readonly HomeSeller[];
}) {
  const t = useTranslations('home');
  const tSeller = useTranslations('seller');
  const locale = useLocale();
  return (
    <section>
      <SectionHead title={title} href={href} />
      {sellers.length === 0 ? (
        <p className="empty">{t('no-sellers')}</p>
      ) : (
        <div className="sellers">
          {sellers.map((s) => {
            const art = s.logo ? SAMPLE_SELLER_ART[s.logo] : undefined;
            const tile = (
              <span className={art ? 'lg art' : 'lg'} aria-hidden="true">
                {art ? <svg viewBox="0 0 64 64">{art}</svg> : s.initials}
              </span>
            );
            return (
              <Link key={s.id} className="seller" href={`/s/${s.id}`}>
                {s.logoImage === undefined ? (
                  tile
                ) : (
                  <LogoPicture image={s.logoImage} fallback={tile} />
                )}
                <b>{s.name}</b>
                {s.minimumOrder === undefined ? null : (
                  <span className="mn">
                    {s.minimumOrder === null
                      ? tSeller('no-minimum')
                      : tSeller('minimum', {
                          amount: formatMoney(s.minimumOrder, locale, { whole: true }),
                        })}
                  </span>
                )}
              </Link>
            );
          })}
        </div>
      )}
    </section>
  );
}

function Products({
  title,
  href,
  products,
}: {
  readonly title: string;
  readonly href: string;
  readonly products: readonly ShelfCard[];
}) {
  const t = useTranslations('home');
  return (
    <section>
      <SectionHead title={title} href={href} />
      {products.length === 0 ? (
        <p className="empty">{t('empty')}</p>
      ) : (
        <div className="grid">
          {products.map((p) => (
            <ProductCard key={p.id} product={p} />
          ))}
        </div>
      )}
    </section>
  );
}
