import { ApiProperty } from '@nestjs/swagger';
import type { Money } from '@mondapac/shared-kernel';
import type {
  ShowcaseProductItem,
  ShowcaseView,
} from '../application/use-cases/list-showcases.use-case';
import { cardSaleBody } from './card-sale-body';
import { CardItemBody, CardSaleBody, MoneyBody, SALE_DESCRIPTION } from './search.dto';

// Bodies of the showcase routes (showcases phase 1). A card's seals are catalog's live badges;
// a rank is a place in the showcase, never a sales figure.

export class ShowcaseSpecialBody {
  @ApiProperty({ format: 'uuid', description: 'The unit the special is on (the card carts it).' })
  variantId!: string;
  @ApiProperty({
    type: MoneyBody,
    nullable: true,
    description:
      "The regular price to show struck through, only when the Market's was-price rule allows " +
      'it and the card shows the was price or the discount; else null (show "Special price").',
  })
  regularPrice!: MoneyBody | null;
  @ApiProperty({
    description:
      'When the special ends (ISO instant): the only time a countdown may show. Drop the special ' +
      'price and timer when it passes.',
  })
  endsAt!: string;
}

export class ShowcaseRatingBody {
  @ApiProperty({ description: 'Average stars, one decimal.' }) average!: number;
  @ApiProperty({ description: 'Published reviews.' }) count!: number;
}

export class ShowcaseItemBody extends CardItemBody {
  @ApiProperty({
    type: MoneyBody,
    nullable: true,
    description: 'The price the card shows (with "Including GST" where prices include it).',
  })
  price!: MoneyBody | null;
  @ApiProperty({ description: 'The units differ in price: show "From".' }) priceFrom!: boolean;
  @ApiProperty({ format: 'uuid', nullable: true, type: String })
  cartVariantId!: string | null;
  @ApiProperty({ type: ShowcaseSpecialBody, nullable: true }) special!: ShowcaseSpecialBody | null;
  @ApiProperty({ type: CardSaleBody, nullable: true, description: SALE_DESCRIPTION })
  sale!: CardSaleBody | null;
  @ApiProperty({
    nullable: true,
    type: Number,
    description: '1-based place in a ranked list (a sold product); null elsewhere.',
  })
  rank!: number | null;
  @ApiProperty({ type: ShowcaseRatingBody, nullable: true }) rating!: ShowcaseRatingBody | null;
}

export class ShowcaseTileBody {
  @ApiProperty({ format: 'uuid', description: 'The brand or category id.' }) id!: string;
  @ApiProperty() slug!: string;
  @ApiProperty({ description: "The name in the Market's language." }) name!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description: "Brands: the logo image id (the site builds the URL); null: the brand's name.",
  })
  logoImageId!: string | null;
  @ApiProperty({ nullable: true, type: String }) logoAlt!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: "Categories: the category image URL; null: the site's built-in art.",
  })
  imageUrl!: string | null;
}

export class ShowcaseBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: ['product', 'brand', 'category'] }) content!: string;
  @ApiProperty({
    enum: ['source', 'fallback'],
    description: 'fallback: the main source had too few; its own title, never rank numbers.',
  })
  from!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description:
      "The admin's title (English until reviewed translations reach buyers); null: automatic.",
  })
  title!: string | null;
  @ApiProperty({ nullable: true, type: String }) subtitle!: string | null;
  @ApiProperty({
    type: Object,
    description:
      'The source shown ({kind} plus window, categoryId, brandId, sellerId or ' +
      'includeSubcategories where it has one): for the automatic title and "Show all" link.',
  })
  source!: Record<string, unknown>;
  @ApiProperty() icon!: string;
  @ApiProperty({ type: Object, description: '{kind: auto | off} or {kind: path, path}.' })
  showAll!: Record<string, unknown>;
  @ApiProperty({ enum: ['carousel', 'grid', 'ranked-list', 'deal-band', 'tile-row'] })
  layout!: string;
  @ApiProperty({ nullable: true, type: Number }) rows!: number | null;
  @ApiProperty({
    type: Object,
    description: '{preset} or {preset: custom, background: #RRGGBB, text: #RRGGBB}.',
  })
  colour!: Record<string, unknown>;
  @ApiProperty({ enum: ['regular', 'compact'] }) cardSize!: string;
  @ApiProperty({ type: Object, nullable: true, description: 'Card details shown (true/false).' })
  card!: Record<string, boolean> | null;
  @ApiProperty({ enum: ['all', 'phone', 'desktop'] }) devices!: string;
  @ApiProperty({ description: 'Rank numbers are shown.' }) ranked!: boolean;
  @ApiProperty({
    description:
      'A personal source ("for you", "recently viewed"): this answer has no items; the buyer ' +
      'site fills it from GET search/showcases/{id}/personal, only with the buyer’s consent, and ' +
      'draws nothing when that is null.',
  })
  personal!: boolean;
  @ApiProperty({
    description:
      'Related rows of the product page: hide the row when no seller has the open product in stock.',
  })
  hideWhenSoldOut!: boolean;
  @ApiProperty({ type: [ShowcaseItemBody], description: 'Product content; empty otherwise.' })
  items!: ShowcaseItemBody[];
  @ApiProperty({
    type: [ShowcaseTileBody],
    description: 'Brand and category content (active brands, categories with live products).',
  })
  tiles!: ShowcaseTileBody[];
}

export class ShowcasesPageBody {
  @ApiProperty({
    format: 'date-time',
    description: "The API's clock: count special timers from it, not the device's.",
  })
  now!: string;
  @ApiProperty({ description: "The Market's IANA time zone: write end dates in it." })
  timeZone!: string;
  @ApiProperty({
    type: [ShowcaseBody],
    description: 'In the order asked; a showcase that is not live or shows too few is absent.',
  })
  showcases!: ShowcaseBody[];
}

export class PersonalShowcasePageBody {
  @ApiProperty({ format: 'date-time', description: "The API's clock." })
  now!: string;
  @ApiProperty({ description: "The Market's IANA time zone." })
  timeZone!: string;
  @ApiProperty({
    type: ShowcaseBody,
    nullable: true,
    description: 'Filled for this shopper; null: not shown to them (no consent, no views, …).',
  })
  showcase!: ShowcaseBody | null;
}

export class ShowcasePreviewBody {
  @ApiProperty({
    enum: ['source', 'fallback', 'none', 'personal'],
    description: 'personal: filled for each consenting buyer; the preview has the look only.',
  })
  from!: string;
  @ApiProperty({ type: ShowcaseBody, nullable: true }) showcase!: ShowcaseBody | null;
}

const money = (value: Money | null) =>
  value === null ? null : { amount: value.amount.toString(), currency: value.currency };

function itemBody(item: ShowcaseProductItem): ShowcaseItemBody {
  return {
    offerId: item.offerId,
    productId: item.productId,
    sellerId: item.sellerId,
    name: item.name,
    shortText: item.shortText,
    categoryIds: [...item.categoryIds],
    primaryImage: item.primaryImage,
    sellerName: item.sellerName,
    badges: item.badges.map(({ typeCode, typeName, artworkKey }) => ({
      typeCode,
      typeName,
      artworkKey,
    })),
    onlyLeft: item.onlyLeft,
    price: money(item.price),
    priceFrom: item.priceFrom,
    cartVariantId: item.cartVariantId,
    special:
      item.special === null
        ? null
        : {
            variantId: item.special.variantId,
            regularPrice: money(item.special.regularPrice),
            endsAt: item.special.endsAt.toString(),
          },
    sale: cardSaleBody(item.sale),
    rank: item.rank,
    rating:
      item.rating === null ? null : { average: item.rating.average, count: item.rating.count },
  };
}

/** The body of one showcase, field by field: nothing a view might add later is passed on. */
export function showcaseBody(view: ShowcaseView): ShowcaseBody {
  return {
    id: view.id,
    content: view.content,
    from: view.from,
    title: view.title,
    subtitle: view.subtitle,
    source: { ...view.source },
    icon: view.icon,
    showAll: { ...view.showAll },
    layout: view.layout,
    rows: view.rows,
    colour: { ...view.colour },
    cardSize: view.cardSize,
    card: view.card === null ? null : { ...view.card },
    devices: view.devices,
    ranked: view.ranked,
    personal: view.personal,
    hideWhenSoldOut: view.hideWhenSoldOut,
    items: view.items.map(itemBody),
    tiles: view.tiles.map(({ id, slug, name, logoImageId, logoAlt, imageUrl }) => ({
      id,
      slug,
      name,
      logoImageId,
      logoAlt,
      imageUrl,
    })),
  };
}
