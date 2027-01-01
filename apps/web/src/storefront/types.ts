import type { ShowcaseIconKey } from '@mondapac/ui/showcase-icons';
import type { StoreHoursAnswer } from '../store-hours/store-hours.ts';
import type { SellerFilters, SellerSort } from '../sellers/sellers-state.ts';
import type { StoreOffers } from './offers.ts';
import type { PhotoSet, ZoomPhoto } from './photos.ts';
import type { PictureSet, PictureSource } from './picture-set.ts';
import type { ModulePicture, WidePicture } from './module-pictures.ts';
import type { BrandHeader, InfoFaq, InfoSection, StripItem } from './info-page-source.ts';

// The storefront's view of the backend contracts. Until PR #401 (pages and content) and
// storefront package 2 (best sellers, special prices, category tree) are on main, the home page
// reads these shapes from the sample source in ./sample-home.ts; only that file changes when the
// API is wired.

/** Integer minor units plus an ISO 4217 code (ADR-0007); never assume a currency. */
export interface Money {
  readonly amount: number;
  readonly currency: string;
}

/**
 * How far the goods of an order (after discounts) are from free delivery, as the server works it
 * out from the delivery zone's threshold. The site shows these amounts and never computes them.
 */
export interface FreeDelivery {
  readonly threshold: Money;
  /** What is still to add; zero once reached. */
  readonly remaining: Money;
  readonly reached: boolean;
}

/**
 * The per-seller mode: how far one seller's goods (after discounts) are from free delivery of that
 * seller's own delivery, as the server works it out from the seller's threshold.
 */
export interface SellerFreeDelivery extends FreeDelivery {
  readonly sellerId: string;
}

/** The structured badge certification builds from evaluateClaim (CLAUDE.md, AI rule R1). */
export interface CertificationBadge {
  /** The certification type's code; the storefront picks the seal artwork by it. */
  readonly type: string;
  /** Accessible label of the seal, e.g. "Halal certified". */
  readonly label: string;
  /**
   * The seal artwork key the type's registry entry names (`text`: the label as a plain badge).
   * Absent on sample data: the seal is then drawn by `type`.
   */
  readonly artwork?: string;
  // The fields below come from the live badge of the product page's read; the samples have none.
  /** Whose certificate it is: the seller's own, or the product manufacturer's. */
  readonly basis?: 'SELLER' | 'MANUFACTURER';
  /** True when this is the seller's own declaration, not an outside body's certificate. */
  readonly sellerClaim?: boolean;
  /** The issuing body's name, when there is one. */
  readonly issuer?: string;
  /** ISO calendar date (`YYYY-MM-DD`) the certificate is valid until. */
  readonly validUntil?: string;
  /** True when the platform confirmed the certificate with its issuer. */
  readonly verifiedWithIssuer?: boolean;
}

/** The use-by or best-before date on the pack of what a near-expiry sale sells. */
export interface PackDate {
  readonly kind: 'USE_BY' | 'BEST_BEFORE';
  /** The day on the pack, `YYYY-MM-DD`. */
  readonly date: string;
}

/** The units of a cart line with a {@link PackDate}, as the server's summary says. */
export interface LinePackDate extends PackDate {
  readonly offerId: string;
  readonly variantId: string;
  readonly units: number;
}

export interface ProductCard {
  readonly id: string;
  readonly name: string;
  /** The seller's public store name; empty when the read does not carry it. */
  readonly sellerName: string;
  /** Category code, used for the fallback illustration when there is no photo. */
  readonly category: string;
  readonly price: Money;
  /**
   * The regular price to show struck through, only when a special applies and the Market's
   * was-price rule allows it (the API decides; see search's specials shelf).
   */
  readonly wasPrice?: Money;
  /**
   * True when `price` is a seller's special in force now, with or without a `wasPrice`: the card
   * shows the "Special price" pill and the special colour. Never a saving amount on its own.
   */
  readonly onSpecial?: boolean;
  /**
   * The price the cart keeps for the unit, only when `price` is a sale price (the API's `sale`):
   * the cart lists the unit at this price and takes the sale off as a discount.
   */
  readonly cartPrice?: Money;
  /** The date on the pack, only when `price` is the price of a near-expiry sale. */
  readonly packDate?: PackDate;
  readonly certifications: readonly CertificationBadge[];
  /** Units left when stock is low; absent when stock is not low. */
  readonly lowStock?: number;
  readonly imageUrl?: string;
  /** `srcset` and size of the photo at `imageUrl`; absent for a placeholder or sample photo. */
  readonly imageSet?: PhotoSet;
  /** Large URLs of every photo the read lists (at most 8), for the image sitemap. */
  readonly largeImages?: readonly string[];
}

/**
 * A product card of a home shelf. The price is absent when the shelf read does not carry it (the
 * best-sellers route gives ids and text only): the card then shows no price and no add button.
 */
export type ShelfCard = Omit<ProductCard, 'price'> & {
  readonly price?: Money;
  /**
   * True when `price` is the lowest of several (a search result whose matching variants differ in
   * price, variants V8): the card reads "From {price}".
   */
  readonly priceFrom?: boolean;
  /** The variant the card opens (`/p/<id>?v=<variantId>`): the one a filter or a GTIN chose. */
  readonly variantId?: string;
  /**
   * The sell unit the card's add button carts (live): set only when the read names exactly one
   * priced, in-stock Variant of the Offer. Without it a live card opens the product page to choose.
   */
  readonly unit?: { readonly offerId: string; readonly variantId: string };
  /**
   * The seller of the Offer the card shows (live): the product page then opens on that Offer
   * (`?o=`), so its price, seller and seals match the card's. Absent on sample data.
   */
  readonly sellerId?: string;
};

export interface SellerSummary {
  readonly id: string;
  readonly name: string;
  readonly initials: string;
  /** Null: the store asks for none. */
  readonly minimumOrder: Money | null;
  /** Key of a sample logo; a real store's own logo is `logoImage`. */
  readonly logo?: string;
}

/**
 * A "Sellers near you" tile. The minimum order is absent when it cannot be told, so the line is
 * optional here. A seller sets no delivery window or fee: delivery is priced at checkout.
 */
export type HomeSeller = Omit<SellerSummary, 'minimumOrder'> & {
  readonly minimumOrder?: Money | null;
  /** The logo the store uploaded; the initials stand in without one. */
  readonly logoImage?: StoreImage;
};

export interface Category {
  readonly code: string;
  readonly name: string;
  readonly shortName: string;
  readonly children: readonly { readonly code: string; readonly name: string }[];
  /** The URL of the picture the admin set; absent: the built-in illustration. */
  readonly picture?: string;
  /** The category page's extras from the live tree (categories C6); absent on sample data. */
  readonly page?: CategoryPageFacts;
}

/** What the category page shows and tells search engines beyond the name (categories C6). */
export interface CategoryPageFacts {
  /** The ancestors, top level first: the breadcrumb between Browse and the category. */
  readonly trail: readonly { readonly code: string; readonly name: string }[];
  /** 0 at the top level (department); 2 is a category (level 3) that may hold products. */
  readonly depth: number;
  readonly shortDescription?: string;
  readonly seo?: {
    readonly title?: string;
    readonly description?: string;
    readonly noindex: boolean;
  };
  /** False when no listed product is on it or below it: the page stays, out of the index. */
  readonly hasLiveProducts?: boolean;
  /** The live product count of each child shown, by slug; absent when the tree does not count. */
  readonly childCounts?: Readonly<Record<string, number>>;
  /** The live products on the category itself, not below it ("Other {name}"). */
  readonly directCount?: number;
}

export interface PromoBanner {
  readonly id: string;
  readonly variant: 'primary' | 'secondary';
  readonly title: string;
  readonly body: string;
  /** Absent when the layout gives no link or no button label. */
  readonly action?: { readonly label: string; readonly href: string };
  readonly images: readonly string[];
  /** An uploaded picture of the library, with the phone one when it has it (page editor 2.4). */
  readonly picture?: WidePicture;
  /** How the admin arranged the banner; absent: text over the picture, at the start, medium. */
  readonly arrange?: {
    readonly text: 'over' | 'beside';
    readonly align: 'start' | 'center';
    readonly height: 'low' | 'medium' | 'high';
  };
}

/** One tile of the Tiles module: a picture or a palette colour, a title and a link. */
export interface TileView {
  readonly title: string;
  readonly href: string;
  readonly picture?: ModulePicture;
  readonly tone: 'tint' | 'brand';
}

/**
 * One slide of a slider position: plain text over an optional image, with one internal link that
 * makes the whole slide clickable. Built only by `slideSetOf` / `legacySlideOf`
 * (src/storefront/slides.ts), which check every field.
 */
export interface HeroSlide {
  readonly id: string;
  readonly title: string;
  readonly body?: string;
  /** The button label; only with `href`. */
  readonly ctaLabel?: string;
  /** A site path (`/offers`), never a URL. */
  readonly href?: string;
  /** A site-relative placeholder path or a URL on our own media origin. */
  readonly image?: {
    readonly src: string;
    readonly alt: string;
    readonly decorative: boolean;
    /** The picture in its sizes and newer formats (an uploaded one only). */
    readonly set?: PictureSet;
  };
  /** Where the text sits along the line of text: start, centre or end (flips in right-to-left). */
  readonly placement: 'start' | 'center' | 'end';
  /** `light`: light text on a dark scrim; `dark`: dark text on a light scrim. */
  readonly tone: 'light' | 'dark';
  readonly sponsored: boolean;
}

/** The slides of one position, as the API answered them and the buyer app re-checked them. */
export interface SlideSet {
  readonly position: string;
  /** The position allows autoplay and the API asked for it. */
  readonly autoplay: boolean;
  readonly slides: readonly HeroSlide[];
}

/** One slide of a slider module, built only by `slidersOf` (./slider-source.ts). */
export interface SliderSlide {
  readonly id: string;
  /** Text beside the picture, text over it, or the picture alone. */
  readonly style: 'beside' | 'over' | 'picture-only';
  readonly textSide: 'start' | 'center' | 'end';
  /** A colour role of the site's look, under a slide's text and until its picture arrives. */
  readonly background: 'plain' | 'soft' | 'brand' | 'dark';
  readonly picture?: WidePicture;
  /**
   * What stays in view when the frame cuts the picture, in percent from the top left; `phone` for
   * the phone picture (slider PR 2.2). Absent: the centre, or the main focus on a phone.
   */
  readonly focus?: { readonly x: number; readonly y: number };
  readonly phoneFocus?: { readonly x: number; readonly y: number };
  /** The short line above the headline. */
  readonly label?: string;
  readonly headline?: string;
  readonly text?: string;
  /** Only with `href`. */
  readonly buttonLabel?: string;
  /** A site path (`/offers`), never a URL. */
  readonly href?: string;
  readonly sponsored: boolean;
  /** The offer line the site writes from the offer the slide follows (PR 1.5); never admin text. */
  readonly offer?: SlideOfferLine;
  /** Phones only or wide screens only (slider PR 3.1); absent: every screen. */
  readonly device?: 'phone' | 'desktop';
}

interface SlideMoney {
  /** Minor units. */
  readonly amount: number;
  readonly currency: string;
}
/**
 * What a slide that follows an offer tells a buyer: the product's special price ("From" when its
 * units differ), or a platform offer's reward with every condition. `endsAt`: an ISO instant.
 */
export type SlideOfferLine = (
  | {
      readonly kind: 'price';
      readonly price: SlideMoney;
      readonly was: SlideMoney | null;
      readonly from: boolean;
    }
  | {
      readonly kind: 'reward';
      readonly reward:
        | { readonly kind: 'percent'; readonly bps: number }
        | { readonly kind: 'fixed'; readonly amount: SlideMoney };
      readonly cap: SlideMoney | null;
      readonly minSpend: SlideMoney | null;
      readonly audience: 'everyone' | 'first-order' | 'returning';
      /** With `returning`: days without an order, or null when the offer names none. */
      readonly returningMinDays: number | null;
      readonly oncePerCustomer: boolean;
      readonly limitedAreas: boolean;
      readonly limitedItems: boolean;
    }
) & { readonly endsAt: string | null; readonly timeZone: string };

/** A slider of the library (CMS > Sliders) as a page's `slider` module draws it. */
export interface SliderView {
  readonly id: string;
  /** One slide at a time, one large card with the edge of the next, or a row of cards. */
  readonly view: 'hero' | 'peek' | 'cards';
  readonly height: 'low' | 'medium' | 'high';
  readonly indicator: 'dots' | 'titles' | 'counter';
  readonly autoplay: 'off' | 'desktop' | 'everywhere';
  /** Seconds a slide stays when the slider moves by itself. */
  readonly seconds: number;
  /** Cards: how many show side by side on a wide screen (2 to 6). */
  readonly cardsPerView: number;
  /** Cards: the shape of every card's picture. */
  readonly cardShape: 'portrait' | 'square' | 'landscape' | 'round';
  /** Peek and Cards: the section's title and its See all link, each when it has one. */
  readonly heading?: { readonly title?: string; readonly href?: string };
  /** Never empty. */
  readonly slides: readonly SliderSlide[];
}

/** How a plan is bought or given; `price` is tax included, absent for an invite. */
export interface PlanOffer {
  readonly kind: 'pass' | 'fee' | 'invite';
  readonly price?: Money;
  readonly months: number;
  readonly trialDays: number;
}

/** A benefit of a plan that is in force, by its key in the benefit library. */
export type PlanBenefit =
  | {
      readonly key: 'assistant.seller';
      readonly messages: number;
      readonly files: number;
      readonly rows: number;
      readonly features: readonly ('price-list' | 'bulk-edit' | 'today' | 'photo-pdf')[];
    }
  | {
      readonly key: 'catalog.photo-studio';
      readonly mode: 'automatic' | 'manual';
      readonly cutouts: number;
    }
  | { readonly key: 'commission.rate'; readonly rateBps: number };

/** A condition of a plan with its live numbers, by its key in the condition library. */
export type PlanCondition =
  | { readonly key: 'orders.spend'; readonly amount: Money; readonly days: number }
  | {
      readonly key: 'orders.count';
      readonly count: number;
      readonly days: number;
      /** Only orders of this amount or more count; zero: every order. */
      readonly minOrder: Money;
    };

/** Conditions of which any one, or all, must hold. Never empty. */
export interface PlanConditions {
  readonly mode: 'all' | 'any';
  readonly items: readonly (PlanCondition | PlanConditions)[];
}

/** A plan as anyone may read it, checked in ./plan-source.ts. */
export interface PlanView {
  readonly id: string;
  readonly name: string;
  readonly description?: string;
  readonly tone: 'neutral' | 'bronze' | 'silver' | 'gold' | 'brand';
  /** The plan a member has without doing anything. */
  readonly isDefault: boolean;
  readonly offers: readonly PlanOffer[];
  readonly benefits: readonly PlanBenefit[];
  /** Who it is for; absent: everyone. */
  readonly audience?: PlanConditions;
  /** What gives it without paying; absent: nothing does. */
  readonly entry?: PlanConditions;
  /** What keeps it; absent: the entry conditions again, when it has any. */
  readonly stay?: PlanConditions;
}

/** The plan modules of a page (./plan-source.ts). */
export type PlanSection =
  | {
      readonly kind: 'plan-cards';
      readonly title?: string;
      readonly audience: 'buyer' | 'seller';
      readonly plans: readonly PlanView[];
      readonly featured?: string;
      /** The most benefit lines a card shows; absent: all. */
      readonly benefitLimit?: number;
      readonly cta?: string;
    }
  | {
      readonly kind: 'plan-comparison';
      readonly title?: string;
      readonly plans: readonly PlanView[];
      /** The benefit keys an admin chose, in order; absent: all. */
      readonly rows?: readonly string[];
      readonly onlyDifferences: boolean;
    }
  | {
      readonly kind: 'plan-calculator';
      readonly title?: string;
      readonly currency: string;
      /** Monthly sales, in whole units of the currency. */
      readonly start: number;
      readonly max: number;
      readonly plans: readonly {
        readonly id: string;
        readonly name: string;
        /** Minor units a month. */
        readonly fee: number;
        readonly rateBps: number;
      }[];
    }
  /** The reader's own level; the texts are the admin's, for either kind of reader. */
  | {
      readonly kind: 'my-membership';
      readonly title?: string;
      readonly signedOutText?: string;
      readonly signedInText?: string;
    };

/** One section of the admin-editable middle of the home page (handoffs/storefront.md). */
export type HomeSection = HomeSectionBody & {
  /** The placement id of the module this section was drawn from; set only on a page with a layout. */
  readonly placement?: string;
  /**
   * The published page and the module this section was drawn from, so the site can count how
   * often the module is shown and clicked. Set only on a public page read, never in a preview.
   */
  readonly block?: { readonly pageId: string; readonly placementId: string };
};

type HomeSectionBody =
  | { readonly kind: 'hero'; readonly set: SlideSet }
  /** A slider module; `first`: it opens the page, so its first picture is fetched at once. */
  | { readonly kind: 'slider'; readonly slider: SliderView; readonly first?: true }
  | { readonly kind: 'promos'; readonly banners: readonly PromoBanner[] }
  | { readonly kind: 'categories'; readonly shape?: 'tile' }
  | { readonly kind: 'sellers'; readonly title: string; readonly href: string }
  /** A showcase of the library (CMS > Showcases), checked and shaped in ./showcase-source.ts. */
  | { readonly kind: 'showcase'; readonly view: ShowcaseView }
  /** The benefits strip (info-strip module): one to four icon items. */
  | { readonly kind: 'strip'; readonly items: readonly StripItem[]; readonly view?: 'grid' }
  /** The Tiles module: a swiping row of up to twelve tiles, or a fixed grid of up to four. */
  | { readonly kind: 'tiles'; readonly view: 'row' | 'grid'; readonly tiles: readonly TileView[] }
  /** A text-block or image-text module, drawn as the information pages draw it. */
  | { readonly kind: 'text'; readonly section: InfoSection }
  /** The questions module (faq). */
  | { readonly kind: 'faq'; readonly faq: InfoFaq; readonly columns?: 2 }
  /** The plans of a membership program: cards, comparison, calculator or the reader's own level. */
  | PlanSection
  /** The brand header of a brand page. */
  | { readonly kind: 'brand'; readonly header: BrandHeader }
  /**
   * A section whose read failed (refused, too slow, unreachable): the page says so with Try
   * again instead of leaving it out. `title` and `href` when the layout names them; a section
   * with neither (the category strip, or the whole layout) shows the message on its own.
   */
  | { readonly kind: 'failed'; readonly title?: string; readonly href?: string }
  | {
      readonly kind: 'products';
      readonly title: string;
      readonly href: string;
      readonly products: readonly ShelfCard[];
    };

/** The layouts the buyer site draws: four for products, Tile row for brands and categories. */
export type ShowcaseLayout = 'carousel' | 'grid' | 'ranked-list' | 'deal-band' | 'tile-row';

/** What a showcase shows: products (cards), or brand or category tiles. */
export type ShowcaseContent = 'product' | 'brand' | 'category';

/** One tile of a brand or category showcase. The link and picture are built by code from checked facts. */
export interface ShowcaseTile {
  readonly id: string;
  readonly name: string;
  /** Internal page: `/brands/<slug>` or `/c/<slug>`. */
  readonly href: string;
  /** A brand's logo (with the alt text its admin wrote); absent: the monogram. */
  readonly logo?: BrandImage & { readonly alt: string };
  /** A category's own image (media origin or site path); absent: the site's built-in art. */
  readonly imageUrl?: string;
  /** The category's slug, for the built-in art. */
  readonly code?: string;
}

/** The ready colours of the library; `custom` carries a checked background and text colour. */
export type ShowcaseColour =
  | { readonly preset: 'plain' | 'framed' | 'soft' | 'brand' | 'deal' | 'dark' }
  | { readonly preset: 'custom'; readonly background: string; readonly text: string };

/** The card details an admin can switch off (design v5, "On each card"). */
export interface ShowcaseCardOptions {
  readonly discountBadge: boolean;
  readonly timeLeft: boolean;
  readonly rating: boolean;
  readonly addToCart: boolean;
  /**
   * The server's clock when the page was drawn (milliseconds): the timer counts from it, never from
   * the buyer's device clock, which may be wrong.
   */
  readonly serverNow?: number;
  /** The Market's IANA time zone, for the end date; absent uses the buyer's own zone. */
  readonly timeZone?: string;
}

/** A card of a showcase: a shelf card with the facts a showcase adds. */
export type ShowcaseCard = ShelfCard & {
  /** 1-based place on a ranked list. */
  readonly rank?: number;
  /** When the special ends (ISO instant): the only time a countdown may show. */
  readonly specialEndsAt?: string;
  readonly rating?: { readonly average: number; readonly count: number };
};

/** One showcase as the buyer site draws it. */
export interface ShowcaseView {
  readonly id: string;
  readonly content: ShowcaseContent;
  readonly layout: ShowcaseLayout;
  readonly title: string;
  /**
   * Set when the title is the automatic one: the section then writes it from the site's own
   * translated texts (`title` stays as the English fallback).
   */
  readonly titleKey?:
    | 'specials'
    | 'bestsellers'
    | 'new-arrivals'
    | 'top-rated'
    | 'featured'
    | 'brands'
    | 'categories'
    | 'for-you'
    | 'recently-viewed'
    // Related products (the product page; related products design v2).
    | 'similar'
    | 'similar-in-stock'
    | 'same-brand'
    | 'same-seller'
    | 'bought-together';
  readonly subtitle?: string;
  /** Key of a showcase icon (packages/ui showcase-icons), or absent for none. */
  readonly icon?: ShowcaseIconKey;
  /** Internal path or https link of "Show all"; absent shows no link. */
  readonly href?: string;
  /** Rows of a grid or ranked list (1 to 3). */
  readonly rows: number;
  readonly colour: ShowcaseColour;
  readonly compact: boolean;
  readonly devices: 'all' | 'phone' | 'desktop';
  readonly card: ShowcaseCardOptions;
  readonly items: readonly ShowcaseCard[];
  /** Brand and category content: the tiles (empty for products). */
  readonly tiles: readonly ShowcaseTile[];
  /**
   * A personal source (for you, recently viewed; phase 5): the shared answer holds the look only,
   * and the cards are read for this buyer on the server (src/storefront/personal-showcase.ts).
   */
  readonly personal?: true;
  /**
   * The kind of the source the cards come from (the fallback's on a fallback), as the API names
   * it; the product page tells its related rows by it.
   */
  readonly sourceKind?: string;
  /** True when the cards are the showcase's fallback, not its own source. */
  readonly fromFallback?: true;
  /** A related row the product page hides while no seller has the open product in stock. */
  readonly hideWhenSoldOut?: true;
}

export interface DeliveryArea {
  /** Where the Market delivers, until the buyer chooses a place; null when it is not known. */
  readonly label: string | null;
}

/** A social network of the footer (the set the API allows). */
export const FOOTER_NETWORKS = [
  'instagram',
  'facebook',
  'tiktok',
  'youtube',
  'x',
  'linkedin',
  'pinterest',
  'whatsapp',
  'telegram',
] as const;
export type FooterNetwork = (typeof FOOTER_NETWORKS)[number];

/** What the footer shows from the admin's settings: the networks that are on with a link, and the ABN. */
export interface FooterDetails {
  readonly social: readonly { readonly network: FooterNetwork; readonly url: string }[];
  /** The company ABN as eleven digits; null shows none. */
  readonly abn: string | null;
  /**
   * Settings › General › Business details (footer management phase 4): the legal name for the
   * copyright line, the trading name and address for the search engines. Null: not set.
   */
  readonly legalName?: string | null;
  readonly tradingName?: string | null;
  readonly address?: BusinessAddress | null;
}

/** The company's address, all five parts. */
export interface BusinessAddress {
  readonly street: string;
  readonly city: string;
  readonly state: string;
  readonly postcode: string;
  /** ISO 3166-1 alpha-2. */
  readonly country: string;
}

import type { FooterPage } from './footer-page.ts';
import type { LeftMenuLink } from './left-menu.ts';
import type { SiteLogo } from './site-logo.ts';

/** A popular search: its text and where it goes (the results of a word, or a category's page). */
export interface PopularSearch {
  readonly label: string;
  readonly href: string;
}

export interface StorefrontContent {
  readonly delivery: DeliveryArea;
  /** The approved left menu's live links; absent draws the usual links. */
  readonly leftMenu?: readonly LeftMenuLink[];
  /** The published Browse menu's live shortcuts (empty hides them); absent draws the usual ones. */
  readonly shortcuts?: readonly LeftMenuLink[];
  /** The admin's popular searches (Settings › Site search); empty hides the section. */
  readonly popularSearches: readonly PopularSearch[];
  readonly categories: readonly Category[];
  readonly sellers: readonly SellerSummary[];
  readonly home: readonly HomeSection[];
  /** Footer links and ABN from the admin's settings; absent shows none. */
  readonly footer?: FooterDetails;
  /** The published footer (CMS › Footer); absent draws the built-in footer. */
  readonly footerPage?: FooterPage;
  /** The Support contact email; absent (or null) falls back to the built-in address. */
  readonly supportEmail?: string | null;
  /** The site logo from the admin's Appearance settings; absent shows the built-in icon and name. */
  readonly logo?: SiteLogo;
}

/** The optional promotion banner above a product listing (an admin-managed content slot). */
export interface ListingBanner {
  readonly title: string;
  readonly body: string;
  readonly action: { readonly label: string; readonly href: string };
  readonly imageUrl?: string;
}

/**
 * A band of the Price filter. `below` and `above` are exclusive; `from` and `to` inclusive. A
 * band has `below`, `above`, or both `from` and `to`.
 */
export interface PriceBand {
  readonly id: string;
  readonly below?: Money;
  readonly from?: Money;
  readonly to?: Money;
  readonly above?: Money;
}

/** What a buyer sees of a seller before ordering: the seller card on the product page. */
export interface SellerProfile {
  /** The seller's id (a UUID with the API on): the cart and `?s=` key, never part of a page URL. */
  readonly id: string;
  /** The URL slug of the seller page (`/s/<slug>`); absent when the store has no public page. */
  readonly slug?: string;
  readonly name: string;
  /** Key of a sample logo; absent for a seller without a profile logo (the default tile shows). */
  readonly logo?: string;
  /** The logo the store uploaded; it wins over `logo`. Absent: the default tile shows. */
  readonly logoImage?: StoreImage;
  /** Absent until the seller public read has it (real data); the card then leaves the line out. */
  readonly city?: string;
  readonly sellingSince?: number;
  /** Certificates the platform checked, named for the card line ("Halal certificate checked"). */
  readonly certificates: readonly { readonly type: string; readonly name: string }[];
  /**
   * Ratings from orders and reviews. Sample data until those exist; v1 may show the static
   * facts only (open question to john), so the card works without them.
   */
  readonly ratings?: {
    /** Whole percent. */
    readonly satisfaction: number;
    readonly count: number;
    readonly onTime: number;
    readonly asDescribed: number;
  };
}

/** One seller's offer of a product; `id` is the cart line key. */
export interface ProductOffer {
  readonly id: string;
  /** The priced Variant, for the cart (real data); sample offers have none. */
  readonly variantId?: string;
  readonly seller: SellerProfile;
  readonly price: Money;
  readonly wasPrice?: Money;
  /**
   * True when `price` is a seller's special in force now (the API gives `special.endsAt`), with or
   * without a `wasPrice`: the page shows the "Special price" pill. A regular price shown struck
   * through is the was-price rule's decision, never this flag's.
   */
  readonly onSpecial?: boolean;
  /** The price the cart keeps for the unit, only when `price` is a sale price (see ProductCard). */
  readonly cartPrice?: Money;
  /** The date on the pack, only when `price` is the price of a near-expiry sale. */
  readonly packDate?: PackDate;
  /** Badges built by certification from evaluateClaim for this offer. */
  readonly certifications: readonly CertificationBadge[];
  readonly lowStock?: number;
  /** Absent when the seller's minimum order cannot be told; the page leaves it out. */
  readonly minimumOrder?: string;
}

/**
 * One Variant of a product the buyer can pick (for example "1 kg" or "5 kg"), with the offers that
 * sell it, lowest price first. Present on a product only when more than one Variant is on sale.
 */
export interface ProductVariant {
  readonly id: string;
  /** The unit label the API gives; absent when it has none (the picker then numbers the option). */
  readonly label?: string;
  /**
   * The option code it has on each of the product's `variantTypes`, in their order; present on every
   * Variant or on none.
   */
  readonly choice?: readonly string[];
  /** False when every seller is out of it: the picker greys it and it cannot be added to the cart. */
  readonly inStock: boolean;
  /**
   * The photos this Variant shows, as positions in the product's `photos` (main photo first),
   * when the seller picked some; absent when it shows the product's photos.
   */
  readonly photoIndexes?: readonly number[];
  readonly offers: readonly [ProductOffer, ...ProductOffer[]];
}

/** One way a product's Variants differ (size, colour), shown as an admin set it up. */
export interface ProductVariantType {
  readonly code: string;
  readonly name: string;
  readonly displayStyle: 'buttons' | 'swatches' | 'dropdown';
  /** The options on sale, in the order to show them. */
  readonly options: readonly {
    readonly code: string;
    readonly label: string;
    /** A checked `#RRGGBB` colour; absent when the option has none. */
    readonly swatch?: string;
  }[];
}

export interface ProductSpecification {
  /** The attribute's code, unique on a product (the row's key); absent on sample rows. */
  readonly code?: string;
  readonly label: string;
  readonly value: string;
  /** The family group's code; rows of one group are next to each other. */
  readonly group?: string;
  /** The group's heading, when the page has a word for the code. */
  readonly groupLabel?: string;
}

/** The product page: the product, its offers (the featured one first) and similar products. */
export interface ProductDetail {
  readonly id: string;
  readonly name: string;
  /** Category code for the illustration when there is no photo ('' when unknown). */
  readonly category: string;
  /**
   * The product's category path from the live tree, top level first (the breadcrumb); absent on
   * sample data and when the tree knows none of the product's categories.
   */
  readonly categoryTrail?: readonly { readonly code: string; readonly name: string }[];
  readonly description: string;
  readonly specifications: readonly ProductSpecification[];
  readonly photos: readonly string[];
  /** Small versions of `photos`, same order and length, for the thumbnail strip. */
  readonly photoThumbs?: readonly string[];
  /** `srcset` and size of each of `photos` (the large rendition), same order and length. */
  readonly photoSets?: readonly PhotoSet[];
  /** The enlarged view of each of `photos` (photo studio 3f), same order and length. */
  readonly photoZooms?: readonly ZoomPhoto[];
  /** The link preview of the first photo (`og`, 1200 x 630, photo studio 3f): the page's og:image. */
  readonly previewImage?: string;
  /**
   * The product's brand while the brand is active (the name and the slug of its `/brands/<slug>`
   * page); absent for a product without one.
   */
  readonly brand?: { readonly slug: string; readonly name: string };
  /**
   * The offers of the page's default Variant; never empty: a product without a sellable offer is
   * not shown.
   */
  readonly offers: readonly [ProductOffer, ...ProductOffer[]];
  /** Every Variant in the owner's order; absent when the product has one. */
  readonly variants?: readonly [ProductVariant, ProductVariant, ...ProductVariant[]];
  /**
   * The choices that tell the Variants apart, one per type; absent when the API gives none that
   * do: the picker then lists the Variants by label.
   */
  readonly variantTypes?: readonly ProductVariantType[];
  readonly similar: readonly ProductCard[];
}

/** What the cart shows of one line's offer (the cart read returns it with each line). */
export interface CartItem {
  readonly name: string;
  readonly sellerId: string;
  /** Live: the product of the line, for the extra points a shop gives on some of its products. */
  readonly productId?: string;
  /** The seller's store name, for an item outside the cart's sellers (a saved item). */
  readonly sellerName?: string;
  /** Category code, for the fallback illustration when there is no photo. */
  readonly category: string;
  readonly price: Money;
  readonly lowStock?: number;
  readonly imageUrl?: string;
  /** The price when the buyer added the line, when it has changed since (the price-changed flag). */
  readonly addedAt?: Money;
}

/** A seller as the cart and checkout show it. Delivery is priced at checkout, not set by the seller. */
export interface SellerTerms {
  readonly id: string;
  readonly name: string;
  /** Key of a sample logo; absent for a seller without a profile logo (the default tile shows). */
  readonly logo?: string;
  /** The logo the store uploaded; it wins over `logo`. Absent: the default tile shows. */
  readonly logoImage?: StoreImage;
  /** The seller's minimum order; absent when it has none. */
  readonly minimumOrder?: Money;
  /** The published store address (`/s/<slug>`); absent when the store page is not published. */
  readonly storeSlug?: string;
}

/** The four ways a buyer can have a seller's part of an order delivered (or collect it). */
export type DeliveryMethod = 'pickup' | 'instant' | 'same_day' | 'scheduled';

/**
 * What the buyer picked for one seller at checkout. A scheduled delivery adds the local day
 * (`YYYY-MM-DD` in the seller's zone) and the window's start (`HH:MM`, the seller's clock).
 */
export interface DeliveryWish {
  readonly method: DeliveryMethod;
  readonly day?: string;
  readonly windowStart?: string;
}

/** Why a method cannot be chosen for a seller; a method the Market switched off is not sent. */
export type MethodReason = 'seller-unsupported' | 'past-cut-off' | 'no-pickup-address';

/**
 * What a method costs the buyer, from the server's stored quote (never from the browser): `free`
 * is a pickup; `quoted` carries the price with its GST apart and the quote to send back at
 * checkout; `no-fleet` no courier can carry it; `failed` no courier gave a price now.
 */
export type MethodPrice =
  | { readonly state: 'free' }
  | {
      readonly state: 'quoted';
      /** Names the stored quote; checkout charges it. */
      readonly quoteId: string;
      /** What the buyer pays, GST included. */
      readonly total: Money;
      /** The GST inside `total`. */
      readonly tax: Money;
      readonly etaMinutes: number | null;
      /** ISO instant; the quote is asked again after it. */
      readonly validUntil: string;
    }
  | { readonly state: 'no-fleet' }
  | { readonly state: 'failed' };

export interface MethodOption {
  readonly method: DeliveryMethod;
  readonly available: boolean;
  readonly reason: MethodReason | null;
  /** Null while the method is unavailable. */
  readonly price: MethodPrice | null;
}

/** A stretch of time: ISO instants, the end not included. */
export interface OpenTime {
  readonly start: string;
  readonly end: string;
}

/** One seller's delivery options for an address. */
export interface SellerDeliveryOptions {
  /** The seller's IANA zone: same day and the scheduled windows use its clock. */
  readonly zone: string;
  /** `HH:MM` local: same-day orders close then. */
  readonly sameDayCutoff: string;
  /** A scheduled window may start up to this many days ahead (today included). */
  readonly scheduledDaysAhead: number;
  readonly scheduledWindowMinutes: number;
  /** Where a pickup is collected: the postcode only; null when the seller offers none. */
  readonly pickupPostcode: string | null;
  /**
   * ISO instant: no scheduled window may start before it, so the seller has the whole acceptance
   * time first; null: no limit.
   */
  readonly earliestWindowStart: string | null;
  /**
   * The stretches of time a scheduled window must lie whole inside (the store's opening hours,
   * without its pauses and closed days); null: no limit.
   */
  readonly scheduledOpenTimes: readonly OpenTime[] | null;
  /** ISO instant: from about when a pickup can be collected; null: nothing to say. */
  readonly collectFrom: string | null;
  /**
   * The Market's methods in the fixed order; a method the Market switched off is absent, and so
   * are instant and same day outside the seller's business hours while acceptance is Manual.
   */
  readonly methods: readonly MethodOption[];
}

/** The address a delivery quote is asked for: a saved address, or a new address's postcode. */
export type QuoteAddress =
  | { readonly kind: 'saved'; readonly id: string }
  | { readonly kind: 'new'; readonly postcode: string };

/**
 * The delivery options of every seller of the basket for an address, or why there are none.
 * `signed-out`: the session ended. `failed`: the quotes could not be asked now (try again).
 */
export type DeliveryOptionsAnswer =
  | { readonly kind: 'ok'; readonly sellers: Readonly<Record<string, SellerDeliveryOptions>> }
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'failed' };

/**
 * How the buyer pays: Stripe's fields on the page (Visa, Mastercard, Apple Pay, Google Pay).
 * Stripe's hosted page was removed (hold-without-card option 1A).
 */
export type PaymentMethod = 'card';

/**
 * How the Card tile takes a card: Stripe's Payment Element (card numbers go to Stripe only; a
 * publishable key of the server's mode) or, with no key in test mode, the sample stand-in that shows no card fields.
 * `paymentMethodConfiguration` is the API's own `pmc_` configuration: Stripe refuses a
 * confirmation token whose Elements options differ from the PaymentIntent it confirms. The API says
 * which keys count (its Connections page); this site's environment serves an API that knows none.
 */
export type CardSetup =
  | {
      readonly kind: 'stripe';
      readonly publishableKey: string;
      readonly paymentMethodConfiguration: string;
      /**
       * The Market's country (ISO 3166-1 alpha-2), the country the Payment Element starts on.
       * Without it Stripe guesses from the buyer's network address (BUG-F11: France in an AU Market).
       */
      readonly country?: string;
    }
  | { readonly kind: 'sample' }
  /** Card payment is off now: no card fields, and nothing can be paid by card. */
  | { readonly kind: 'off' };

/** What Pay sends: the order as the buyer sees it, checked again by the server before a charge. */
export interface PayRequest {
  readonly method: PaymentMethod;
  /** Stripe's confirmation token (`ctoken_...`); null for the sample. */
  readonly confirmationToken: string | null;
  readonly address: QuoteAddress;
  /** Quantity per item id. */
  readonly lines: Readonly<Record<string, number>>;
  /**
   * The method per seller id, the stored quote the buyer saw (never a price the server trusts)
   * and, for a scheduled delivery, the window.
   */
  readonly delivery: Readonly<
    Record<
      string,
      {
        readonly method: DeliveryMethod;
        readonly quoteId: string | null;
        readonly window: { readonly start: string; readonly end: string } | null;
        /** The price the buyer saw, for the "price changed" comparison only. */
        readonly total: Money;
      }
    >
  >;
  readonly discountCode: string | null;
  /** The whole total of the order the buyer saw (what the card pays is this less `credit`). */
  readonly total: Money;
  /** The store credit the buyer chose to use, as shown; null pays all by card. */
  readonly credit?: Money | null;
}

/**
 * The answer to Pay. Nothing is charged unless it is `paid`: a changed delivery price or stock,
 * or a declined card, says so first.
 */
export type PayAnswer =
  /**
   * The card holds the money (or the sample preview "paid"). The order is confirmed only by
   * Stripe's signed event a moment later, so a live order (`orderId`) is read again before the
   * page says it is paid (BUG-044). `orderId` is null on sample data.
   */
  | {
      readonly kind: 'paid';
      /** The order's reference from the API; null when it could not be read just now (sample data has its own). */
      readonly reference: string | null;
      /** Each seller part's reference by seller id (`MP-7K3D-9QXA-2`); empty when not read. */
      readonly parts: Readonly<Record<string, string>>;
      readonly orderId: string | null;
    }
  | {
      readonly kind: 'price-changed';
      readonly changes: readonly {
        readonly sellerId: string;
        readonly was: Money;
        readonly now: Money;
      }[];
      /** The new options, for the page to show. */
      readonly options: Readonly<Record<string, SellerDeliveryOptions>>;
    }
  | {
      readonly kind: 'stock-changed';
      readonly changes: readonly {
        readonly itemId: string;
        readonly was: number;
        readonly now: number;
      }[];
    }
  /**
   * The order total the server computed is not the one the buyer saw (an item price, a fee, a tax
   * or a discount moved): nothing was reserved or charged. The cart is read again.
   */
  | { readonly kind: 'total-changed'; readonly was: Money; readonly now: Money }
  /**
   * The store credit this order can use is not the one the buyer saw (null: none now): nothing was
   * charged.
   */
  | { readonly kind: 'credit-changed'; readonly now: Money | null }
  /** The sign-in details changed lately: no credit until then (null: the time is not known). */
  | { readonly kind: 'credit-locked'; readonly until: string | null }
  /** The buyer confirms with an emailed code before this credit is spent; nothing was charged. */
  | { readonly kind: 'confirm-credit' }
  /** Pay again cannot fix it: the page says where to look (`cart` sends the buyer to the cart). */
  | { readonly kind: 'refused'; readonly reason: PayRefusal }
  /** The session ended: the buyer logs in again. */
  | { readonly kind: 'signed-out' }
  /** Too many attempts; null when the API gave no wait. */
  | { readonly kind: 'throttled'; readonly retryAfterSeconds: number | null }
  | { readonly kind: 'declined' }
  /**
   * The card payment may have gone through, or an earlier one is still running (BUG-041): the
   * answer never came back, or the API refused a second Pay while the first runs. The buyer is
   * never told that nothing was charged, and Pay waits.
   */
  | {
      readonly kind: 'checking';
      /** The API's wait before Pay can work again; null when none was given (an answer lost). */
      readonly retryAfterSeconds: number | null;
    }
  /**
   * A unit of the cart was already paid for in this order of the buyer (the cart was not cleared
   * yet, or a line came back with its old date): nothing was reserved or charged now. Never shown
   * as a payment of this attempt; the buyer looks at that order or removes the items.
   */
  | {
      readonly kind: 'already-ordered';
      readonly reference: string | null;
      readonly orderId: string;
    }
  | { readonly kind: 'failed' };

/** Why the API refused an order Pay again cannot fix. */
/**
 * `in-demand`: every refused line is a low-stock item that other buyers' unpaid holds already
 * fill (inventory reason `held`); it may free up within minutes.
 */
export type PayRefusal =
  | 'discount'
  | 'address'
  | 'delivery'
  | 'cart'
  | 'stock'
  | 'in-demand'
  /** Every refused line is one this buyer abandoned too often lately (inventory `cooling-down`). */
  | 'cool-down';

/**
 * SAMPLE ONLY: the sample cart's stand-in for the tax a GST-inclusive total holds ("Includes A$x
 * GST"). The real cart takes the server's figure ({@link ServerIncludedTax}) and never a share.
 */
export interface IncludedTaxPreview {
  /** Share of a tax-inclusive amount that is tax, as a fraction. */
  readonly share: { readonly numerator: number; readonly denominator: number };
}

/**
 * The tax the API worked out for the items of one cart, each product at its own rate. It holds for
 * that cart only: after a change the figure is unknown until the cart is read again.
 */
export interface ServerIncludedTax {
  readonly amount: Money;
  /** The cart the figure is for (`cartKey`). */
  readonly cartKey: string;
}

/**
 * What the API takes off the goods of one cart without a code and whoever buys (sales and offers of
 * the sellers). It holds for that cart only, like {@link ServerIncludedTax}.
 */
export interface ServerCartDiscount {
  readonly amount: Money;
  /** The cart the figure is for (`cartKey`). */
  readonly cartKey: string;
}

/** What became of a discount code the buyer typed, as the server says it. */
export type DiscountCodeAnswer =
  | { readonly status: 'applied' }
  /** `remaining`: what is still to add to the cart before the code works. */
  | { readonly status: 'refused'; readonly reason: 'minimum-spend'; readonly remaining: Money }
  | {
      readonly status: 'refused';
      readonly reason:
        /** One answer for every code this buyer cannot use, so it says nothing about the code. */
        | 'not-usable'
        | 'ended'
        | 'own-limit-reached'
        | 'no-saving'
        | 'delivery-not-chosen'
        | 'too-many-attempts';
    };

/** The discount code kept for this cart. */
export interface AppliedDiscount {
  readonly code: string;
  /** Sample data only: the share off the items. 0 on the API, which prices the code itself. */
  readonly percentOff: number;
  /** The server's last answer to the code; absent until it answered (and on sample data). */
  readonly answer?: DiscountCodeAnswer;
  /** The coupon as it was chosen: its name while the server lists none. Not kept over a reload. */
  readonly coupon?: CouponTerms;
}

/** What a coupon of this buyer gives. */
export interface CouponTerms {
  /** Sent as the code. Not shown: it may be a reference, which is nothing the buyer knows. */
  readonly use: string;
  /** The text of a public code the buyer added to their account; null for the others. */
  readonly code: string | null;
  readonly reward:
    | { readonly kind: 'percent'; readonly percent: number }
    | { readonly kind: 'fixed'; readonly amount: Money }
    /** The delivery from one store of the order. */
    | { readonly kind: 'free-delivery' };
  /** The most a percentage takes off; null for no limit. */
  readonly cap: Money | null;
  /** An ISO date-time, written as a day of `timeZone`; null for no end. */
  readonly endsAt: string | null;
  readonly timeZone: string;
  /** Good for some products or shops only. */
  readonly limitedItems: boolean;
}

/** A coupon of this buyer against this cart, as the server priced it. */
export interface CartCoupon extends CouponTerms {
  readonly outcome:
    /** What more comes off than with no code. */
    | { readonly status: 'usable'; readonly saving: Money }
    | { readonly status: 'refused'; readonly reason: 'minimum-spend'; readonly remaining: Money }
    | {
        readonly status: 'refused';
        readonly reason:
          | 'not-usable'
          | 'ended'
          | 'own-limit-reached'
          | 'no-saving'
          | 'delivery-not-chosen'
          | 'held';
      };
}

/** One discount of an order, for its own line in the summary. */
export interface DiscountLine {
  readonly kind: 'code' | 'first-order' | 'gift' | 'offer' | 'delivery';
  /** The seller whose offer or gift it is; null for a discount of the marketplace. */
  readonly sellerId: string | null;
  readonly amount: Money;
}

/** A gift with purchase of a store in the cart, as the server says it stands. */
export interface CartGift {
  readonly sellerId: string;
  readonly productId: string;
  readonly productName: string;
  /** Free in this cart, earned but not in the cart, or for a bigger cart. */
  readonly state: 'given' | 'earned' | 'spend-more';
  readonly units: number;
  /** `spend-more` only: what is still to add from this store. */
  readonly remaining: Money | null;
  /** The highest price of one unit: a dearer size of the product is not free. */
  readonly maxPrice: Money;
  /** Only some goods of the store count toward the minimum. */
  readonly selectedGoods: boolean;
}

/** Everything the cart drawer and the cart page need beside the lines themselves. */
export interface CartSource {
  readonly items: Readonly<Record<string, CartItem>>;
  readonly sellers: Readonly<Record<string, SellerTerms>>;
  /** Null when the server could not work the tax out: the cart then shows no tax line. */
  readonly tax: IncludedTaxPreview | ServerIncludedTax | null;
  /** Absent when the API gives nothing off (or, for a sample cart, never). */
  readonly automaticDiscount?: ServerCartDiscount;
  /**
   * SAMPLE ONLY: the codes the sample accepts, by code. The backend's validate endpoint replaces
   * this list; who funds a discount and its GST treatment are not settled.
   */
  readonly sampleDiscounts: Readonly<Record<string, AppliedDiscount>>;
}

export interface SavedAddress {
  readonly id: string;
  readonly firstName: string;
  readonly lastName: string;
  /** Street address and unit. */
  readonly street: string;
  /** The API's second line and courier note; kept so a save does not drop them (not on the form). */
  readonly line2: string | null;
  readonly suburb: string;
  /** The state or region code ("QLD"); null in a Market whose addresses have none. */
  readonly region: string | null;
  readonly postcode: string;
  readonly phone: string;
  readonly deliveryNotes: string | null;
  readonly isDefault: boolean;
}

/** The signed-in customer (checkout, the account menu). */
export interface CheckoutCustomer {
  readonly firstName: string;
  readonly fullName: string;
  readonly email: string;
  readonly addresses: readonly SavedAddress[];
}

/** The area the platform delivers to; a new address outside it is refused at checkout. */
export interface ServiceArea {
  /** The names of the areas open for delivery, as one phrase; null when they could not be read. */
  readonly name: string | null;
  /** Sample only: the region of every address ("QLD"). With the API the postcode check gives it. */
  readonly regionCode: string | null;
  /** Sample only: the postcodes delivered to. With the API the postcode check answers. */
  readonly postcodes: readonly { readonly from: string; readonly to: string }[];
  /**
   * The keyboard the postcode field asks for. Market configuration: "numeric" only where the
   * market's codes are digits only; absent means "text" (letters and spaces are valid in some
   * markets).
   */
  readonly postcodeInput?: 'numeric' | 'text';
}

/** What a postcode check needs (src/delivery/area-check.ts). */
export interface AreaCheckSource {
  readonly serviceArea: ServiceArea;
  /**
   * Who answers whether a postcode is delivered to: `sample` checks `serviceArea.postcodes` in the
   * browser; `api` asks the API's delivery area (API_BASE_URL set).
   */
  readonly areaCheck: 'sample' | 'api';
}

export interface CheckoutSource extends AreaCheckSource {
  /** The account a sample log-in signs in to; the session gives it when checkout is wired. */
  readonly customer: CheckoutCustomer;
  /** Sample only: the order Pay creates gives its reference when checkout is wired. */
  readonly orderReference: string;
  /** The address modal's search and map: the Deliver to modal's own. */
  readonly locator: DeliveryLocatorSource;
  readonly card: CardSetup;
}

/** The API's answer for one postcode: `off` while the storefront reads sample data. */
export type DeliveryAreaAnswer =
  | { readonly kind: 'off' }
  /** `region`: the postcode's region code; null when the API does not know (or send) it. */
  | { readonly kind: 'in' | 'out'; readonly region: string | null }
  | { readonly kind: 'failed' };

/** A point on the map (WGS 84 degrees). */
export interface GeoPoint {
  readonly lat: number;
  readonly lng: number;
}

/** An address or a suburb the address lookup knows. */
export interface Place {
  readonly id: string;
  /** The street part ("12 Example Street"); empty for a suburb. */
  readonly street: string;
  readonly suburb: string;
  /** The state or region as written in an address ("QLD"). */
  readonly region: string;
  readonly postcode: string;
  readonly point: GeoPoint;
}

/** The box around an outline. */
export interface MapBounds {
  readonly north: number;
  readonly south: number;
  readonly west: number;
  readonly east: number;
}

/**
 * An area's outline: polygons, each an outer ring followed by its holes, as WGS 84 points. A ring
 * need not repeat its first point at the end.
 */
export type AreaShape = readonly (readonly (readonly GeoPoint[])[])[];

/** The outlines of the areas open for delivery, as the buyer site's /api/deliver-to/area gives them. */
export interface AreaOutline {
  readonly areas: readonly {
    readonly code: string;
    /** Display names by language tag; always has "en". */
    readonly names: Readonly<Record<string, string>>;
    readonly shape: AreaShape;
  }[];
  /** Around every outline; null when no area is open. */
  readonly bounds: MapBounds | null;
  /** The shapes' credit line ("Based on ... data, CC BY 4.0"), or null. */
  readonly credit: string | null;
}

/**
 * What the Deliver to modal needs: the service area (ServiceArea config), the map and address
 * search when they are connected, and without an API the sample places its stubbed lookup knows.
 */
export interface DeliveryLocatorSource {
  readonly area: {
    /** As {@link ServiceArea.name}; the outline's own names win once it is read. */
    readonly name: string | null;
    /** The sample's outline; empty when {@link outlineFromApi} (the modal then fetches it). */
    readonly boundary: AreaShape;
  };
  /**
   * True when the API is configured: the modal reads the real outlines of the areas open for
   * delivery (ServiceArea, FE-098) from /api/deliver-to/area when it opens, so the shape is not in
   * every page. False or absent: the sample outline above.
   */
  readonly outlineFromApi?: boolean;
  /** Where the pin starts when the buyer has not chosen a place the lookup can find. */
  readonly start: Place;
  /** Sample only: the addresses the stubbed search finds. */
  readonly addresses: readonly Place[];
  /** Sample only: the suburbs the stubbed reverse lookup uses. */
  readonly suburbs: readonly Place[];
  /**
   * True when the address lookup is live (the API's address search and its delivery area). False or
   * absent: with {@link outlineFromApi} the buyer types suburb and postcode; without it the stubbed
   * lookup on the sample places above answers.
   */
  readonly live?: boolean;
  /**
   * The map (Mapbox GL JS, ADR-0048): its public token and style. Absent: the modals have no map.
   */
  readonly map?: { readonly token: string; readonly style: string };
}

/**
 * A certification type the store holds a valid certificate of, as the seller page shows it. Contract
 * of the seller read: only types whose certificate the platform reviewed and that is valid now, so
 * the page makes no date check of its own (CERT-*). It is about the store, never about a product.
 */
export interface SellerCertificate {
  /** The certification type's code (CERT-*); the label it allows comes from evaluateClaim only. */
  readonly type: string;
  /** Display name of the type, e.g. "Halal". */
  readonly name: string;
  /** What the type means, in the platform's own words: plain text. Absent when it has none. */
  readonly description?: string;
}

/** A product on the seller page; `listedAt` (an ISO date) orders the Newest sort. */
export interface SellerProduct extends ProductCard {
  readonly listedAt: string;
}

/**
 * One page of the store's products from the API (`search/products?store=`): cards in name order.
 * No total is known (the API answers `hasMore`), so the tab shows no count.
 */
export type StoreProducts =
  | {
      readonly kind: 'ok';
      readonly items: readonly ShelfCard[];
      readonly page: number;
      readonly hasMore: boolean;
    }
  | { readonly kind: 'failed'; readonly page: number };

/**
 * The public seller page (`/s/<slug>`): profile, terms, certificates and products. Fields marked
 * "not known yet" are absent while the seller read has no source for them (the API answers name,
 * area, year and minimum order today): the page then leaves that part out, never shows "none".
 */
export interface SellerShop {
  /** The URL slug. */
  readonly id: string;
  /** The seller's id (a UUID) when the store read gives it; the Follow button needs it. */
  readonly sellerId?: string;
  readonly name: string;
  /** Key of a sample logo; absent for a seller without a profile logo (the default tile shows). */
  readonly logo?: string;
  /** The logo the store uploaded; it wins over `logo`. Absent: the default tile shows. */
  readonly logoImage?: StoreImage;
  /** The banner the store uploaded. Absent: the default banner shows. */
  readonly banner?: StoreImage;
  /** Suburb and city only, or the ServiceArea's name; the seller's address is never shown. */
  readonly location: string;
  readonly sellingSince: number;
  /** Not known yet when absent. */
  readonly about?: string;
  /** What the platform checked of the business, e.g. "ABN checked by Mondapac". Not known yet when absent. */
  readonly businessCheck?: string;
  /** Absent when the seller has no minimum order (unless `minimumUnknown`). */
  readonly minimumOrder?: Money;
  /** The minimum order cannot be told now: no minimum line is shown. */
  readonly minimumUnknown?: true;
  /** The area the seller delivers to. Not known yet when absent. */
  readonly deliversTo?: string;
  /** Not known yet when absent: the Certificates tab is left out, never "no certificates". */
  readonly certificates?: readonly SellerCertificate[];
  /** Absent for a new seller without ratings; shown only behind the seller-ratings feature. */
  readonly ratings?: {
    readonly satisfaction: number;
    readonly onTime: number;
    readonly asDescribed: number;
    readonly count: number;
  };
  /** The categories of its products, in display order. Not known yet when absent. */
  readonly categories?: readonly { readonly code: string; readonly name: string }[];
  /** In popularity order. Not known yet when absent: the Products tab is left out. */
  readonly products?: readonly SellerProduct[];
  /**
   * The store's products read from the API, one page. Used instead of `products` when the seller
   * read is real: the tab then pages through the cards and shows a failed read inside the tab.
   */
  readonly storeProducts?: StoreProducts;
  /** The store's live offers; absent when it has none (or the read failed): no Offers tab. */
  readonly offers?: StoreOffers;
  /**
   * When the store is open. Absent while the Market does not use store hours; `failed` when they
   * could not be read in time: the open page then asks for them itself.
   */
  readonly hours?: StoreHoursAnswer | 'failed';
}

/**
 * A store picture (logo or banner) the store published: where the buyer site serves it from and
 * its pixels, so the page can reserve the space. Absent when the store has none.
 */
export interface StoreImage {
  readonly src: string;
  readonly width: number;
  readonly height: number;
  /** The same picture in the newer formats (AVIF, then WebP), for a `<picture>`; `src` is the JPEG. */
  readonly sources?: readonly PictureSource[];
}

/** A seller page with every part known: what the sample data gives. */
export type CompleteSellerShop = SellerShop &
  Required<
    Pick<
      SellerShop,
      'about' | 'businessCheck' | 'deliversTo' | 'certificates' | 'categories' | 'products'
    >
  >;

/** Where one seller's part of an order is. */
export type OrderPartStatus =
  | 'waiting'
  | 'paid'
  /** Paid, and the seller has not yet accepted or rejected it (seller accept flow). */
  | 'awaiting-acceptance'
  /** The seller accepted it and is preparing it. */
  | 'preparing'
  /** Ready (the seller said so). */
  | 'confirmed'
  | 'out-for-delivery'
  | 'delivered'
  | 'cancelled'
  /** The seller rejected it: cancelled and refunded in full. */
  | 'rejected'
  /** The seller did not answer, or did not get it ready, in time: cancelled and refunded in full. */
  | 'expired';

/** Who or what cancelled a part: the API's `cancelKind` (the platform's `not-ready` and `expired` are told apart). */
export type PartCancelKind =
  'admin' | 'customer' | 'seller-rejected' | 'expired' | 'not-ready' | 'uncollected';

/** The whole order's state, as the Orders filter groups it. */
export type OrderStatus = 'in-progress' | 'delivered' | 'cancelled';

/** One line of a placed order, with the name and price it had when it was ordered. */
export interface OrderLine {
  /** The offer bought; Buy again adds it to the cart when it is still sold. */
  readonly offerId: string;
  readonly name: string;
  readonly category: string;
  readonly quantity: number;
  readonly unitPrice: Money;
  readonly imageUrl?: string;
}

/**
 * The code a buyer shows the seller when collecting a part in person (pickup). It exists only
 * while the seller has marked the part ready and it is not collected yet. The buyer sees it;
 * the seller never does.
 */
export interface PickupCode {
  /** Exactly four digits, leading zeros kept. */
  readonly code: string;
  /** Wrong codes the seller may still try before the part is locked. */
  readonly attemptsLeft: number;
  /** True after five wrong codes: the buyer must ask for a new code. */
  readonly locked: boolean;
}

/** One seller's part of an order: each seller prepares and delivers its own part. */
export interface OrderPart {
  readonly sellerId: string;
  /** The part's own reference from the API (`MP-7K3D-9QXA-2`). */
  readonly reference: string;
  readonly sellerName: string;
  readonly status: OrderPartStatus;
  /**
   * The part's own id when it comes from the API: the key of the buyer's cancel route. Sample
   * parts have none.
   */
  readonly sellerOrderId?: string;
  /** Who cancelled the part, once it is cancelled, rejected or expired. */
  readonly cancelKind?: PartCancelKind;
  /** How the part is delivered, as the buyer chose it. */
  readonly deliveryMethod: DeliveryMethod;
  /** The day the part was delivered (ISO date), once it is. */
  readonly deliveredOn?: string;
  /** The instant (ISO 8601 UTC) behind `deliveredOn`, to show the day in the Market's zone. */
  readonly deliveredAt?: string;
  /** The delivery fee, GST included, before any discount; zero for a pickup. */
  readonly deliveryFee: Money;
  /** What promotions took off this seller's items (absent: none). */
  readonly discount?: Money;
  /** What promotions took off the delivery fee (absent: none). */
  readonly deliveryDiscount?: Money;
  /** The buyer's note to this seller at checkout. */
  readonly note?: string;
  /** Set for a pickup part that is ready and not collected yet. */
  readonly pickup?: PickupCode;
  /** ISO instant: until when a ready pickup part can be collected; then it is cancelled and refunded. */
  readonly collectBy?: string;
  /**
   * Where a pickup part is collected, as display lines, from payment until it is collected; null
   * when the address cannot be read now, absent when the API shows none for the part. Personal data
   * of the seller: shown on the buyer's order page only, never logged or stored.
   */
  readonly pickupAddress?: readonly string[] | null;
  /** The delivery fleet's tracking page, when it gave one. Shown only if it is an https URL. */
  readonly trackingUrl?: string;
  /** The courier will be late: when it is now expected (ISO instant) and the delivery's zone. */
  readonly delay?: { readonly expectedAt: string; readonly zone: string };
  readonly lines: readonly OrderLine[];
}

/** A placed order as the buyer's account shows it. */
export interface AccountOrder {
  /** The order's id when it comes from the API (its page's key); sample orders have none. */
  readonly id?: string;
  readonly reference: string;
  /** The day it was placed (ISO date). */
  readonly placedOn: string;
  /** The instant (ISO 8601 UTC) behind `placedOn`; live orders only. The page shows its day in the Market's time zone. */
  readonly placedAt?: string;
  readonly status: OrderStatus;
  /** The delivery address, as one line with its label. */
  readonly deliveredTo: string;
  readonly parts: readonly [OrderPart, ...OrderPart[]];
  /** How it was paid, when store credit paid a part or all of it; absent for a card alone. */
  readonly paid?: { readonly credit: Money; readonly card: Money };
  /** The GST included in the total, as the order's tax record gives it. */
  readonly includedTax: Money;
  /** False for a real order without a tax record (placed before tax was frozen): no GST line. */
  readonly taxKnown?: boolean;
}

/** A list the buyer named (Saved lists), holding offer ids. */
export interface NamedList {
  readonly id: string;
  readonly name: string;
  readonly offerIds: readonly string[];
}

/** The buyer's paid orders per Orders tab, counted by the API over every order (not the page read). */
export interface OrderTabCounts {
  readonly all: number;
  readonly 'in-progress': number;
  readonly delivered: number;
  readonly cancelled: number;
}

/** The signed-in buyer's account: profile, orders, address book and lists. */
export interface AccountSource extends AreaCheckSource {
  /** True when the storefront talks to the API: the session, profile and address book are real. */
  readonly live: boolean;
  readonly customer: CheckoutCustomer;
  readonly mobile: string;
  /** Newest first. */
  readonly orders: readonly AccountOrder[];
  /** Live only: the API's counts per Orders tab; absent when they could not be read. */
  readonly orderCounts?: OrderTabCounts;
  /** The Market's IANA time zone, from the session (live only): order days are counted in it. */
  readonly marketTimezone?: string;
  /**
   * False when the buyer signed up with an emailed code or Google and never chose a password
   * (live only, from the session): Settings offers "Set a password" by emailed link instead of a
   * change that asks for the current one. Absent: a password is assumed.
   */
  readonly passwordSet?: boolean;
  readonly lists: readonly NamedList[];
}

/** One store card of the sellers page (`/sellers`). */
export interface SellerListing {
  /** The URL slug of the seller page. */
  readonly id: string;
  readonly name: string;
  /** Key of a sample logo; absent for a seller without a profile logo (the default tile shows). */
  readonly logo?: string;
  /** The logo the store uploaded; it wins over `logo`. Absent: the default tile shows. */
  readonly logoImage?: StoreImage;
  /** Suburb only; the seller's address is never shown. */
  readonly city: string;
  readonly sellingSince: number;
  /** Absent for a new seller without ratings; shown only behind the seller-ratings feature. */
  readonly ratings?: { readonly satisfaction: number; readonly count: number };
  /** The labels evaluateClaim allows the seller (CERT-*); never free text. */
  readonly certifications: readonly { readonly type: string; readonly name: string }[];
  readonly categories: readonly { readonly code: string; readonly name: string }[];
  /** Whether it delivers today to the buyer's location. */
  readonly sameDay: boolean;
  /** First approved in the last 60 days, as the API says; absent: judge by the ratings. */
  readonly newStore?: boolean;
  /** The delivery methods the store offers (`pickup`, `instant`, `same-day`, `scheduled`). */
  readonly delivery?: readonly string[];
  /** The goods amount from which its delivery is free; absent: none, or not known now. */
  readonly freeDeliveryOver?: Money;
  /** Absent when the seller has no minimum order (unless `minimumUnknown`). */
  readonly minimumOrder?: Money;
  /** The minimum order cannot be told now: no minimum line is shown. */
  readonly minimumUnknown?: true;
  /** Not known yet when absent. */
  readonly productCount?: number;
  /** Up to three products for the card's footer. */
  readonly thumbnails: readonly { readonly category: string; readonly imageUrl?: string }[];
  /**
   * Whether it delivers to the buyer's location. Absent when that is not known: the API has no
   * per-store delivery area, so the live sellers list never claims it.
   */
  readonly deliversHere?: boolean;
  /** Kilometres from the buyer's location; only when the location is inside the delivery area. */
  readonly distanceKm?: number;
}

/** A minimum-order bucket of the sellers filter; `max` absent for "No minimum order". */
export interface MinimumBucket {
  readonly id: string;
  readonly max?: Money;
}

/** Where the buyer's location stands against the delivery area. */
export type BuyerLocation = 'inside' | 'outside' | 'unknown';

/** The sellers page's read: filters and sort as the URL gives them, and how many to return. */
export interface SellerQuery {
  readonly filters: SellerFilters;
  /** Text to find in the store name; absent for none. */
  readonly search?: string | undefined;
  readonly sort: SellerSort;
  readonly limit: number;
}

/** A filter option with the number of stores it holds, counted over every store. */
export interface SellerFacet {
  readonly id: string;
  readonly count: number;
}

export interface SellerFacets {
  readonly newSellers: number;
  readonly sameDay: number;
  readonly certifications: readonly (SellerFacet & { readonly name: string })[];
  readonly categories: readonly (SellerFacet & { readonly name: string })[];
  readonly minimums: readonly (SellerFacet & { readonly bucket: MinimumBucket })[];
  /**
   * Stores per delivery method (`pickup`, `instant`, `same-day`, `scheduled`), every method listed
   * even at 0. Absent when the read does not count delivery methods.
   */
  readonly delivery?: readonly SellerFacet[];
  /** Stores rated 4 stars and up. Absent when seller ratings are off: the group stays hidden. */
  readonly topRated?: number;
  /** Stores with free delivery now. Absent while the Market gives none: the option stays hidden. */
  readonly freeDelivery?: number;
  /** Stores with a special price or an offer now. Absent when the read does not count them. */
  readonly offers?: number;
  /** Stores open now. Absent while the Market does not use store hours: the option stays hidden. */
  readonly openNow?: number;
  /** Stores the buyer follows. Only in a signed-in buyer's own read: a visitor has no such option. */
  readonly following?: number;
  /** Only when the buyer's location is inside the delivery area. */
  readonly distances: readonly { readonly km: number; readonly count: number }[];
}

export interface SellerResults {
  /** The first `limit` matching stores, in the sort's order. */
  readonly items: readonly SellerListing[];
  /** Matching stores. */
  readonly total: number;
  /** Every store in the Market, with no filter; 0 means there are no sellers yet. */
  readonly all: number;
  readonly location: BuyerLocation;
  readonly facets: SellerFacets;
  /** The sorts the read can order by; every sort when absent. */
  readonly sorts?: readonly SellerSort[];
  /** False when the read cannot filter yet: the page offers no filter. */
  readonly filtersOffered?: false;
  /** The answer is this signed-in buyer's own (it knows what they follow): never shared. */
  readonly personal?: true;
  /** "Stores I follow" was asked without a session: no store is listed and the page offers sign-in. */
  readonly signInToFollow?: true;
}

/**
 * A product that is no longer sold or was removed (`/p/<id>`). A sold-out product that is still
 * listed is a normal product page; this is only for removed ones. The reason is never shown.
 */
export interface UnavailableProduct {
  readonly id: string;
  readonly name: string;
  readonly category: string;
  readonly imageUrl?: string;
  readonly seller: { readonly id: string; readonly name: string };
  /** Up to four products: the same category first, then the same seller. */
  readonly similar: readonly ProductCard[];
}

/**
 * A store that is not taking orders (`/s/<slug>`): paused, suspended or not live yet. Buyers never
 * see which; the page shows the static facts only and other stores that deliver to them.
 */
export interface ClosedStore {
  readonly id: string;
  readonly name: string;
  /** Key of a sample logo; absent for a seller without a profile logo (the default tile shows). */
  readonly logo?: string;
  /** Suburb only; the seller's address is never shown. */
  readonly city: string;
  readonly sellingSince: number;
  readonly location: BuyerLocation;
  /** Up to three open stores that deliver to the buyer, as the sellers page shows them. */
  readonly others: readonly SellerListing[];
}

/**
 * What the sell page needs from the Market: the area and business identifier
 * its copy names, and the seller panel's sign-in page. Never a default Market's values in code.
 */
export interface SellerSignUpSetup {
  /** Whether the Market takes new sellers now; false also when the API could not be read. */
  readonly open: boolean;
  /** Where the Market delivers now, for example "Greater Brisbane"; null when it is not known. */
  readonly serviceArea: string | null;
  /** The scheme of the Market's business number (`abn`); null when it has none or was not read. */
  readonly businessIdentifier: string | null;
  /** The seller panel's sign-in page (another host: seller and customer accounts are separate). */
  readonly sellerSignInUrl: string;
  /** The on-screen keyboard of a postcode, as the address forms use it. */
  readonly postcodeInput?: 'numeric' | 'text' | undefined;
}

/**
 * Whether the Market takes new sellers at a postcode (`GET sellers/onboarding-area`). `unknown`:
 * not a postcode of the Market. `throttled` and `failed` say nothing about the area.
 */
export type SellerAreaAnswer = {
  readonly kind: 'open' | 'not-yet' | 'unknown' | 'throttled' | 'failed';
};

/** The fields of the seller sign-up form. */
export type SellerSignUpField = 'name' | 'email';

/** Why a field was refused; the form shows one message per code. */
export type SellerSignUpFieldError =
  'required' | 'name-length' | 'name-characters' | 'email-format';

/**
 * The answer to a seller sign-up. `accepted` is the same for every address, new or already
 * registered (identity AC 21): the page never says whether an account exists. `next` is the seller
 * panel's code page, with the one-time reference of this sign-up in the fragment.
 */
export type SellerSignUpAnswer =
  | { readonly kind: 'accepted'; readonly next: string }
  | {
      readonly kind: 'invalid';
      readonly fields: Readonly<Partial<Record<SellerSignUpField, SellerSignUpFieldError>>>;
    }
  | { readonly kind: 'throttled'; readonly retryAfterSeconds: number }
  /** The Market takes no new sellers now; the same for every address. */
  | { readonly kind: 'closed' }
  | { readonly kind: 'failed' };

/** A brand's picture (logo or header) with its pixels, so the page reserves the space. */
export interface BrandImage {
  readonly src: string;
  readonly width: number;
  readonly height: number;
}

/** One brand of the A to Z index: a link to its page, with the logo when it has one. */
export interface BrandEntry {
  readonly slug: string;
  readonly name: string;
  /** Written as the logo's `alt`; only with a logo. */
  readonly logo?: BrandImage & { readonly alt: string };
}

/** The A to Z index (`/brands`): sections by first letter, `#` for any other first character. */
export interface BrandIndex {
  readonly sections: readonly { readonly letter: string; readonly brands: readonly BrandEntry[] }[];
  /** True when the brand list was cut: there are more brands than one answer holds. */
  readonly truncated: boolean;
}

/** A brand page's header (`/brands/<slug>`). */
export interface Brand {
  readonly slug: string;
  readonly name: string;
  /** The short description in the buyer's language, else the text it was written in. */
  readonly summary?: string;
  /** The language `summary` is in; absent when the answer does not say. */
  readonly summaryLocale?: string;
  /** The admin's search texts, English only; an absent text is the automatic one. */
  readonly seo?: {
    readonly title?: string;
    readonly description?: string;
    readonly noindex: boolean;
  };
  /** ISO 3166-1 alpha-2, upper case. */
  readonly originCountry?: string;
  readonly logo?: BrandImage & { readonly alt: string };
  /** `focus`: what stays in view when the header is cut, in percent; absent: the centre. */
  readonly header?: BrandImage & { readonly focus?: { readonly x: number; readonly y: number } };
  /** Products of the brand live in the buyer's Market. */
  readonly productCount: number;
}

/**
 * The brand page: the brand and a page of its products. `all` is false for the short list under
 * the header (with its "See all N" link), true for the full list with the numbered pager.
 */
export interface BrandPage {
  readonly brand: Brand;
  readonly products: StoreProducts;
  readonly all: boolean;
}

/** A merged brand's page (brands upgrade PR 2.4): the slug to go to, and whether that is for good. */
export interface BrandMove {
  readonly movedTo: string;
  /** False while the merge can still be undone: a 307, because browsers keep a 308. */
  readonly permanent: boolean;
}

/**
 * Cashback an order earned that is not in the wallet yet (customers phase 4c): display only, never
 * part of a balance. `creditOn` is the day (YYYY-MM-DD) it is expected (the seller's payout
 * release), or null once that has passed and it is on its way.
 */
export interface UpcomingCashback {
  readonly amount: { readonly amount: number; readonly currency: string };
  readonly creditOn: string | null;
}
