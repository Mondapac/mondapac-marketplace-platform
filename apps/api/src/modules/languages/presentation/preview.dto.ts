import { ApiProperty } from '@nestjs/swagger';
import type { PreviewCatalogue } from '../application/use-cases/read-language-preview.use-case';
import type { RedeemedPreview } from '../application/use-cases/redeem-language-preview.use-case';
import type { StartedPreview } from '../application/use-cases/start-language-preview.use-case';
import { PREVIEW_SURFACES, type PreviewSurface } from '../domain/preview';

export class StartPreviewRequest {
  @ApiProperty({
    example: 'fa',
    description: 'An added language of the Market; on the site a Draft or Published one',
  })
  language!: string;
  @ApiProperty({
    required: false,
    enum: PREVIEW_SURFACES,
    default: 'site',
    description: 'Where to preview: the buyer site (also when left out) or a panel',
  })
  surface?: PreviewSurface;
}

export class StartedPreviewBody {
  @ApiProperty({
    description:
      'The address on the surface to open in a new tab; it carries the one-time link token. Shown once, never stored.',
  })
  url!: string;
  @ApiProperty({ description: 'One hour after the start (UTC)' }) expiresAt!: string;
}

export class RedeemPreviewRequest {
  @ApiProperty({ description: 'The one-time link token from the address' }) token!: string;
}

export class RedeemedPreviewBody {
  @ApiProperty({ description: "The preview cookie value; the surface's server sets it HttpOnly" })
  cookie!: string;
  @ApiProperty() language!: string;
  @ApiProperty({ description: 'When the preview ends (UTC)' }) expiresAt!: string;
}

export class PreviewCatalogueBody {
  @ApiProperty() language!: string;
  @ApiProperty({ description: 'When the preview ends (UTC)' }) expiresAt!: string;
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    description: 'Saved texts of every status but Obsolete by key; a missing key shows its English',
  })
  messages!: Record<string, string>;
  @ApiProperty({
    required: false,
    description:
      'In the admin panel only: the account of the admin who started the preview. The panel shows it to no other signed-in admin.',
  })
  startedBy?: string;
}

export class EndedPreviewBody {
  @ApiProperty({ description: 'False when there was no open preview for the cookie' })
  ended!: boolean;
}

export const startedPreviewBody = (value: StartedPreview): StartedPreviewBody => ({
  url: value.url,
  expiresAt: value.expiresAt.toString(),
});

export const redeemedPreviewBody = (value: RedeemedPreview): RedeemedPreviewBody => ({
  cookie: value.cookie,
  language: value.language,
  expiresAt: value.expiresAt.toString(),
});

export const previewCatalogueBody = (
  value: PreviewCatalogue,
  surface: PreviewSurface,
): PreviewCatalogueBody => ({
  language: value.language,
  expiresAt: value.expiresAt.toString(),
  messages: { ...value.messages },
  // The buyer site and the seller panel have no admin accounts to compare it with.
  ...(surface === 'admin-panel' ? { startedBy: value.startedBy } : {}),
});
