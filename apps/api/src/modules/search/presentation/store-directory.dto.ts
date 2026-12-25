import { ApiProperty, ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import type { Money } from '@mondapac/shared-kernel';
import {
  DIRECTORY_DELIVERY_METHODS,
  DIRECTORY_SORTS,
  type DirectoryPage,
} from '../domain/store-directory';
import { MoneyBody } from './search.dto';

class DirectoryLabelBody {
  @ApiProperty() code!: string;
  @ApiProperty({ description: "The name in the Market's default language." }) name!: string;
}

class DirectoryLogoBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() width!: number;
  @ApiProperty() height!: number;
}

class DirectoryRatingBody {
  @ApiProperty({ description: 'Average stars times 100 (460 is 4.6).' }) averageTimes100!: number;
  @ApiProperty({ description: 'Satisfied buyers of rated orders, whole percent.' })
  satisfiedPercent!: number;
  @ApiProperty({ description: 'Rated orders.' }) count!: number;
}

export class DirectoryStoreBody {
  @ApiProperty({ description: 'The store address.' }) slug!: string;
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
  @ApiProperty() name!: string;
  @ApiProperty() serviceAreaCode!: string;
  @ApiProperty({ type: String, nullable: true }) serviceAreaName!: string | null;
  @ApiProperty({ description: 'Year of the first approval.' }) sellingSince!: number;
  @ApiProperty({ description: 'First approved in the last 60 days.' }) newStore!: boolean;
  @ApiPropertyOptional({
    type: MoneyBody,
    nullable: true,
    description: 'Null: no minimum. Absent: cannot be told now (show no minimum line).',
  })
  minimumOrder?: MoneyBody | null;
  @ApiProperty({ type: DirectoryLogoBody, nullable: true }) logo!: DirectoryLogoBody | null;
  @ApiProperty({ type: [DirectoryLabelBody], description: 'Business activities, main first.' })
  activities!: DirectoryLabelBody[];
  @ApiProperty({
    type: [DirectoryLabelBody],
    description:
      'Certification types the seller holds a valid, platform-reviewed certificate of now.',
  })
  certifications!: DirectoryLabelBody[];
  @ApiProperty({
    type: [String],
    enum: DIRECTORY_DELIVERY_METHODS,
    nullable: true,
    description: 'Null when shipping could not answer.',
  })
  delivery!: string[] | null;
  @ApiProperty({
    type: DirectoryRatingBody,
    nullable: true,
    description: "Null while ratings are off or under the Market's minimum of ratings.",
  })
  rating!: DirectoryRatingBody | null;
  @ApiProperty({ description: 'Sellable Offers of the store.' }) productCount!: number;
  @ApiProperty({
    type: MoneyBody,
    nullable: true,
    description:
      'Delivery from the store is free from this goods amount now. Null: not free, or not known.',
  })
  freeDeliveryOver!: MoneyBody | null;
}

class CountedLabelBody extends DirectoryLabelBody {
  @ApiProperty() count!: number;
}

class DeliveryFacetBody {
  @ApiProperty({ enum: DIRECTORY_DELIVERY_METHODS }) method!: string;
  @ApiProperty() count!: number;
}

class MinimumFacetBody {
  @ApiProperty({ description: '`none`, or `le-<amount in minor units>`.' }) id!: string;
  @ApiPropertyOptional({ type: MoneyBody, description: 'Absent for `none`.' }) max?: MoneyBody;
  @ApiProperty() count!: number;
}

class RatingFacetBody {
  @ApiProperty({ description: 'Average stars at least.' }) min!: number;
  @ApiProperty() count!: number;
}

class DirectoryFacetsBody {
  @ApiProperty({ type: [CountedLabelBody] }) types!: CountedLabelBody[];
  @ApiProperty({ type: [CountedLabelBody] }) certifications!: CountedLabelBody[];
  @ApiProperty({ type: [DeliveryFacetBody] }) delivery!: DeliveryFacetBody[];
  @ApiProperty({ type: [MinimumFacetBody] }) minimums!: MinimumFacetBody[];
  @ApiProperty() newStores!: number;
  @ApiProperty({
    type: RatingFacetBody,
    nullable: true,
    description: 'Null while ratings are off.',
  })
  rating!: RatingFacetBody | null;
  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Null while the Market gives no free delivery.',
  })
  freeDelivery!: number | null;
  @ApiProperty({ description: 'Stores with something on special or on offer now.' })
  offers!: number;
  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Stores open at this moment. Null while the Market does not use store hours, or when they ' +
      "can't be read now: the filter is then not on offer.",
  })
  openNow!: number | null;
}

export class StoreDirectoryPageBody {
  @ApiProperty({ type: [DirectoryStoreBody] }) items!: DirectoryStoreBody[];
  @ApiProperty({ description: 'Stores matching the filters.' }) total!: number;
  @ApiProperty({ description: 'Every public store, no filter (0: no stores yet).' }) all!: number;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ type: [String], enum: DIRECTORY_SORTS }) sorts!: string[];
  @ApiProperty({
    type: DirectoryFacetsBody,
    description:
      "Every option of every group, even at 0; each group's counts apply the other groups' filters.",
  })
  facets!: DirectoryFacetsBody;
}

class MyDirectoryFacetsBody extends DirectoryFacetsBody {
  @ApiProperty({
    type: Number,
    nullable: true,
    description: "Stores the customer follows, under the other filters. Null: can't be told now.",
  })
  following!: number | null;
}

export class MyStoreDirectoryPageBody extends OmitType(StoreDirectoryPageBody, ['facets']) {
  @ApiProperty({ type: MyDirectoryFacetsBody }) facets!: MyDirectoryFacetsBody;
}

const money = (value: Money): MoneyBody => ({
  amount: value.amount.toString(),
  currency: value.currency,
});

/** The page as JSON: money as decimal strings, nothing beyond the allow-list. */
export function storeDirectoryBodyOf(page: DirectoryPage): StoreDirectoryPageBody {
  return {
    items: page.items.map((store) => ({
      slug: store.slug,
      sellerId: store.sellerId,
      name: store.name,
      serviceAreaCode: store.serviceAreaCode,
      serviceAreaName: store.serviceAreaName,
      sellingSince: store.sellingSince,
      newStore: store.newStore,
      ...(store.minimumOrder === undefined
        ? {}
        : { minimumOrder: store.minimumOrder === null ? null : money(store.minimumOrder) }),
      logo: store.logo,
      activities: store.activities.map(({ code, name }) => ({ code, name })),
      certifications: store.certifications.map(({ code, name }) => ({ code, name })),
      delivery: store.delivery === null ? null : [...store.delivery],
      rating: store.rating,
      productCount: store.productCount,
      freeDeliveryOver: store.freeDeliveryOver === null ? null : money(store.freeDeliveryOver),
    })),
    total: page.total,
    all: page.all,
    page: page.page,
    pageSize: page.pageSize,
    sorts: [...page.sorts],
    facets: {
      types: page.facets.types.map((t) => ({ ...t })),
      certifications: page.facets.certifications.map((c) => ({ ...c })),
      delivery: page.facets.delivery.map((d) => ({ ...d })),
      minimums: page.facets.minimums.map((m) => ({
        id: m.id,
        ...(m.max === undefined ? {} : { max: money(m.max) }),
        count: m.count,
      })),
      newStores: page.facets.newStores,
      rating: page.facets.rating,
      freeDelivery: page.facets.freeDelivery,
      offers: page.facets.offers,
      openNow: page.facets.openNow,
    },
  };
}

/** The signed-in customer's page: the public body plus their own `following` count. */
export function myStoreDirectoryBodyOf(page: DirectoryPage): MyStoreDirectoryPageBody {
  const body = storeDirectoryBodyOf(page);
  return { ...body, facets: { ...body.facets, following: page.facets.following ?? null } };
}
