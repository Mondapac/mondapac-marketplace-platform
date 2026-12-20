import { ApiProperty } from '@nestjs/swagger';
import { ServiceAreaFleetOptionView } from './service-area-switches.dto';

export class ServiceAreaFormBody {
  @ApiProperty({ description: 'The code of the area (never changes).' })
  code!: string;

  @ApiProperty({ description: 'The English name of the area.' })
  name!: string;

  @ApiProperty({ type: String, nullable: true })
  region!: string | null;

  @ApiProperty({ type: [String], description: 'Postcode entries ("4000-4179", "4205").' })
  postcodes!: string[];

  @ApiProperty({ description: 'The version an edit or archive sends back as expectedVersion.' })
  version!: number;

  @ApiProperty({ description: 'Sellers whose stored area is this area, drafts included.' })
  sellerCount!: number;

  @ApiProperty({ type: [String], description: 'The regions an area may name in this Market.' })
  regions!: string[];

  @ApiProperty({ type: [String], description: 'The city fleets that serve the area, by code.' })
  fleets!: string[];

  @ApiProperty({
    type: [ServiceAreaFleetOptionView],
    description: 'The city fleets the area may list, in order.',
  })
  fleetOptions!: ServiceAreaFleetOptionView[];
}

export class ServiceAreaFormRequest {
  @ApiProperty({ description: 'The English name, 1 to 80 characters.' })
  name!: string;

  @ApiProperty({ type: String, nullable: true, description: 'A region of the Market, or null.' })
  region!: string | null;

  @ApiProperty({
    type: [String],
    description: 'Postcodes and ranges ("4000-4179", "4205"), 1 to 200 entries.',
  })
  postcodes!: string[];

  @ApiProperty({
    required: false,
    type: [String],
    description:
      'The city fleets that serve the area, by code, each once (the form lists them). Absent: an ' +
      'edit keeps the current fleets, a new area has none.',
  })
  fleets?: string[];

  @ApiProperty({ required: false, nullable: true, description: 'A reason, 1 to 500 characters.' })
  note?: string | null;
}

export class ServiceAreaCreateRequest extends ServiceAreaFormRequest {
  @ApiProperty({
    description: 'Lower-case letters, digits and hyphens, 1 to 64; fixed once saved.',
    pattern: '^[a-z0-9][a-z0-9-]{0,63}$',
  })
  code!: string;
}

export class ServiceAreaEditRequest extends ServiceAreaFormRequest {
  @ApiProperty({ description: "The area's version the admin saw.", minimum: 1 })
  expectedVersion!: number;
}

export class ServiceAreaCheckRequest extends ServiceAreaFormRequest {
  @ApiProperty({ required: false, description: 'For an edit: the code of the area being edited.' })
  code?: string;
}

export class ServiceAreaArchiveRequest {
  @ApiProperty({ description: "The area's version the admin saw.", minimum: 1 })
  expectedVersion!: number;

  @ApiProperty({ required: false, nullable: true, description: 'A reason, 1 to 500 characters.' })
  note?: string | null;
}

export class ServiceAreaEntryProblemView {
  @ApiProperty({ description: 'The entry as typed (trimmed, at most 25 characters).' })
  entry!: string;

  @ApiProperty({ enum: ['invalid', 'pattern', 'region', 'taken'] })
  code!: string;

  @ApiProperty({ required: false, description: 'For taken: the code of the area holding it.' })
  area?: string;
}

export class ServiceAreaSourceView {
  @ApiProperty()
  name!: string;

  @ApiProperty()
  licence!: string;

  @ApiProperty()
  attribution!: string;
}

export class ServiceAreaOutlineView {
  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description: 'GeoJSON MultiPolygon, WGS 84 [longitude, latitude].',
  })
  boundary!: Record<string, unknown>;

  @ApiProperty({ type: ServiceAreaSourceView })
  source!: ServiceAreaSourceView;

  @ApiProperty({ description: 'Postal areas of the bundled file the entries cover.' })
  postalAreas!: number;

  @ApiProperty()
  points!: number;

  @ApiProperty({ description: 'Over the 20 000-point cap: cannot be saved.' })
  tooLarge!: boolean;
}

/** A seller a save moves (ADR-0060 decision 7). */
export class ServiceAreaSellerMoveView {
  @ApiProperty()
  sellerId!: string;

  @ApiProperty({ type: String, nullable: true, description: 'The store name the seller entered.' })
  storeName!: string | null;

  @ApiProperty({
    enum: ['in', 'out'],
    description: '`in`: joins this area; `out`: leaves it.',
  })
  direction!: 'in' | 'out';

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'For `in` the area the seller leaves, for `out` the one it joins; null for none.',
  })
  otherArea!: string | null;
}

/** A seller of the area whose postcode is not known yet: it keeps its area. */
export class ServiceAreaUnplacedSellerView {
  @ApiProperty()
  sellerId!: string;

  @ApiProperty({ type: String, nullable: true })
  storeName!: string | null;
}

/** The sellers a save moves, with the first 100 of each list. */
export class ServiceAreaSellerMovesView {
  @ApiProperty()
  moveCount!: number;

  @ApiProperty({ type: [ServiceAreaSellerMoveView], description: 'The first 100, by seller id.' })
  moves!: ServiceAreaSellerMoveView[];

  @ApiProperty({ description: 'Sellers of the area whose postcode is not known: they stay.' })
  unplacedCount!: number;

  @ApiProperty({ type: [ServiceAreaUnplacedSellerView], description: 'The first 100.' })
  unplaced!: ServiceAreaUnplacedSellerView[];
}

/** What archiving an area would do to its sellers. */
export class ServiceAreaArchiveCheckBody {
  @ApiProperty()
  code!: string;

  @ApiProperty()
  version!: number;

  @ApiProperty({ type: ServiceAreaSellerMovesView })
  sellers!: ServiceAreaSellerMovesView;
}

export class ServiceAreaCheckBody {
  @ApiProperty({ type: [String], description: 'The valid entries as they will be stored.' })
  entries!: string[];

  @ApiProperty()
  postcodeCount!: number;

  @ApiProperty({ type: [ServiceAreaEntryProblemView] })
  problems!: ServiceAreaEntryProblemView[];

  @ApiProperty({ description: 'For an edit: sellers whose stored area is this area.' })
  sellerCount!: number;

  @ApiProperty({ description: 'For an edit: the list drops a postcode the area holds now.' })
  shrinks!: boolean;

  @ApiProperty({
    description: 'The save moves sellers in or out of the area: a reason (note) is required.',
  })
  movesSellers!: boolean;

  @ApiProperty({ type: ServiceAreaSellerMovesView })
  sellers!: ServiceAreaSellerMovesView;

  @ApiProperty({ type: ServiceAreaOutlineView, nullable: true })
  outline!: ServiceAreaOutlineView | null;
}

export class ServiceAreaSavedBody {
  @ApiProperty()
  code!: string;

  @ApiProperty({ description: "The area's version after the save." })
  version!: number;

  @ApiProperty({ description: 'False when nothing differed (nothing written).' })
  changed!: boolean;
}
