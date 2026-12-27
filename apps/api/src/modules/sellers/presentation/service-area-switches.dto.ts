import { ApiProperty } from '@nestjs/swagger';

export class ServiceAreaSwitchRowView {
  @ApiProperty({ description: 'The code of the area (never changes).' })
  code!: string;

  @ApiProperty({ type: String, nullable: true })
  region!: string | null;

  @ApiProperty({ description: 'Whether sellers in this area may sign up.' })
  sellerOnboardingEnabled!: boolean;

  @ApiProperty({ description: 'Whether buyers in this area may check out with delivery.' })
  deliveryEnabled!: boolean;

  @ApiProperty({ description: 'The version a switch change sends back as expectedVersion.' })
  version!: number;

  @ApiProperty({ type: [String], description: 'Postcode entries ("4000-4179", "4205").' })
  postcodes!: string[];

  @ApiProperty({ description: 'How many postcodes the entries cover.' })
  postcodeCount!: number;

  @ApiProperty({ description: 'Sellers whose stored area is this area, drafts included.' })
  sellerCount!: number;

  @ApiProperty({
    description: 'People on the waiting list whose postcode is in this area; a number, never who.',
  })
  waitingCount!: number;
}

export class WaitingPostcodeView {
  @ApiProperty()
  postcode!: string;

  @ApiProperty()
  count!: number;
}

export class WaitingOutsideAreasView {
  @ApiProperty({ description: 'People on the waiting list in postcodes that no area lists.' })
  count!: number;

  @ApiProperty({ type: [WaitingPostcodeView], description: 'The most asked-for, at most 10.' })
  postcodes!: WaitingPostcodeView[];
}

export class ServiceAreaFleetOptionView {
  @ApiProperty({ description: 'The fleet code (mondapac_drive, uber_direct, ...).' })
  code!: string;

  @ApiProperty({ description: 'The name the admin sees.' })
  name!: string;

  @ApiProperty({ description: 'False when configuration switches the fleet off (shown greyed).' })
  enabled!: boolean;
}

export class ServiceAreaSwitchesBody {
  @ApiProperty({ description: 'True when the caller holds sellers.service-area.manage.' })
  canManage!: boolean;

  @ApiProperty({ type: [ServiceAreaSwitchRowView] })
  areas!: ServiceAreaSwitchRowView[];

  @ApiProperty({ type: WaitingOutsideAreasView })
  waitingOutside!: WaitingOutsideAreasView;

  @ApiProperty({ type: [String], description: 'The regions an area may name in this Market.' })
  regions!: string[];

  @ApiProperty({
    type: [ServiceAreaFleetOptionView],
    description: 'The city fleets an area may list (not Australia Post: it serves outside them).',
  })
  fleets!: ServiceAreaFleetOptionView[];
}

export class ServiceAreaSwitchRequest {
  @ApiProperty({ enum: ['sellerOnboarding', 'delivery'] })
  switch!: 'sellerOnboarding' | 'delivery';

  @ApiProperty()
  on!: boolean;

  @ApiProperty({ description: "The area's version the admin saw.", minimum: 1 })
  expectedVersion!: number;
}

export class ServiceAreaSwitchedBody {
  @ApiProperty()
  code!: string;

  @ApiProperty()
  sellerOnboardingEnabled!: boolean;

  @ApiProperty()
  deliveryEnabled!: boolean;

  @ApiProperty({ description: "The area's version after the change." })
  version!: number;

  @ApiProperty({ description: 'False when the switch already held the value (nothing written).' })
  changed!: boolean;
}

export class ServiceAreaHistoryEntryView {
  @ApiProperty()
  code!: string;

  @ApiProperty()
  version!: number;

  @ApiProperty({
    enum: ['seeded', 'created', 'switched', 'postcodes', 'names', 'region', 'archived'],
  })
  change!: string;

  @ApiProperty({
    type: 'object',
    nullable: true,
    additionalProperties: true,
    description: 'The state before (switched: { switch, on }); null for seeded and created.',
  })
  before!: Record<string, unknown> | null;

  @ApiProperty({ type: 'object', additionalProperties: true })
  after!: Record<string, unknown>;

  @ApiProperty({ description: 'ISO 8601 instant.' })
  changedAt!: string;

  @ApiProperty({ type: String, nullable: true, description: "The admin's display name." })
  changedBy!: string | null;

  @ApiProperty({ description: 'True for the platform seed from configuration.' })
  bySystem!: boolean;

  @ApiProperty({ type: String, nullable: true })
  note!: string | null;
}

export class ServiceAreaHistoryBody {
  @ApiProperty({ type: [ServiceAreaHistoryEntryView], description: 'Newest first, at most 50.' })
  entries!: ServiceAreaHistoryEntryView[];
}
