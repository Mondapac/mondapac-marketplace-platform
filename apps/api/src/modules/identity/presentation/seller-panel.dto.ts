import { ApiProperty } from '@nestjs/swagger';
import { SELLER_PANEL_REASONS } from '../domain/acting-session';

/** Body of `POST identity/admin/sellers/:sellerId/panel` (SEL-08, ADR-0088). */
export class OpenSellerPanelRequest {
  @ApiProperty({
    enum: SELLER_PANEL_REASONS,
    description: 'Why the admin opens the panel: a code, kept in the audit log.',
  })
  reason!: string;
}

export class SellerPanelOpened {
  @ApiProperty({ enum: ['seller-panel.opened'] })
  code!: 'seller-panel.opened';

  @ApiProperty({
    description:
      'The address to open in a new tab. Its fragment is a secret that works once, for 60 ' +
      'seconds: never store or log it.',
  })
  url!: string;

  @ApiProperty({ format: 'date-time', description: 'When the opening ends at the latest.' })
  endsAt!: string;
}

/** Body of `POST identity/seller/support-session`. */
export class EnterSellerPanelRequest {
  @ApiProperty({ description: 'The hand-over secret of the address fragment.' })
  handover!: string;
}

export class SellerPanelEntered {
  @ApiProperty({ enum: ['seller-panel.entered'] })
  code!: 'seller-panel.entered';
}

/** On the seller session answer: the admin looking at this panel. */
export class SellerSessionActingAs {
  @ApiProperty({ type: String, nullable: true, description: "The admin's display name." })
  adminName!: string | null;
}
