import { ApiProperty } from '@nestjs/swagger';
import type { FoundPlace } from '../application/use-cases/search-delivery-places.use-case';

export class MapPointBody {
  @ApiProperty({ example: -27.48, description: '-90 to 90' }) lat!: number;
  @ApiProperty({ example: 153.02, description: '-180 to 180' }) lng!: number;
}

export class SearchPlacesRequest {
  @ApiProperty({
    maxLength: 120,
    description: 'What was typed. Under 3 characters nothing is asked and `places` is empty.',
  })
  q!: string;

  @ApiProperty({ type: MapPointBody, required: false, description: 'Ranks nearer places first.' })
  near?: MapPointBody;
}

export class AddressTextRequest {
  @ApiProperty({ minLength: 3, maxLength: 120 }) q!: string;
}

export class FoundPlaceBody {
  @ApiProperty() id!: string;
  @ApiProperty({ example: '12 Example Street', description: 'Empty for a suburb.' })
  street!: string;
  @ApiProperty({ example: 'Underwood' }) suburb!: string;
  @ApiProperty({ example: 'QLD' }) region!: string;
  @ApiProperty({ example: '4119' }) postcode!: string;
  @ApiProperty({ type: MapPointBody }) point!: MapPointBody;
}

export class FoundPlacesBody {
  @ApiProperty({ type: [FoundPlaceBody], description: 'At most 6, best first.' })
  places!: FoundPlaceBody[];
}

export class OneFoundPlaceBody {
  @ApiProperty({ type: FoundPlaceBody, nullable: true }) place!: FoundPlaceBody | null;
}

/** An address for the setup's form: no position and no id of the search service. */
export class FoundStreetBody {
  @ApiProperty({ example: '12 Example Street' }) street!: string;
  @ApiProperty({ example: 'Underwood' }) suburb!: string;
  @ApiProperty({ example: 'QLD' }) region!: string;
  @ApiProperty({ example: '4119' }) postcode!: string;
}

export class FoundStreetsBody {
  @ApiProperty({ type: [FoundStreetBody], description: 'At most 6, best first.' })
  places!: FoundStreetBody[];
}

export class OneFoundStreetBody {
  @ApiProperty({ type: FoundStreetBody, nullable: true }) place!: FoundStreetBody | null;
}

export class SellerAddressSearchBody {
  @ApiProperty({ description: 'Whether addresses can be searched now.' }) on!: boolean;
}

export const placeBody = ({ id, street, suburb, region, postcode, point }: FoundPlace) => ({
  id,
  street,
  suburb,
  region,
  postcode,
  point: { lat: point.lat, lng: point.lng },
});

export const streetBody = ({ street, suburb, region, postcode }: FoundPlace): FoundStreetBody => ({
  street,
  suburb,
  region,
  postcode,
});
