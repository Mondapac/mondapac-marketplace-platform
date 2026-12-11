import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { PhotoStudioRepository } from '../ports/photo-studio.repository';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';

/** What the shop tile needs of the studio settings (photo studio phase 3j). */
export interface PublicPhotoTile {
  /**
   * The studio background as `#RRGGBB`, so the tile behind a studio photo is the same colour and
   * the photo has no visible edge. Null while the studio is off: the tile keeps its own colour.
   */
  readonly backgroundHex: string | null;
}

export interface PublicPhotoTileDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly photoStudio: PhotoStudioRepository;
}

const HEX = /^#[0-9A-Fa-f]{6}$/;

/**
 * `catalog.public-photo-tile` (photo studio phase 3j): the background colour of the shop tile, from
 * the Market's studio settings. Rule `anonymous`: a colour only, nothing else of the settings. A
 * Market that never saved settings, or has the studio off, or whose stored value is not a plain
 * hex colour, answers null (the tile keeps its own colour). One read-only unit.
 */
export class PublicPhotoTileQuery extends UseCase<
  Record<string, never>,
  PublicPhotoTile,
  { readonly code: 'photo-tile.unavailable' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.public-photo-tile',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PublicPhotoTileDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<PublicPhotoTile, { readonly code: 'photo-tile.unavailable' }>> {
    const read = await this.deps.unitOfWork.run(
      context.market,
      async () => ok(await this.deps.photoStudio.currentSettings(context.market)),
      { readOnly: true },
    );
    if (!read.ok) return err({ code: 'photo-tile.unavailable' });
    const settings = read.value;
    const hex = settings !== null && settings.enabled ? settings.backgroundHex : null;
    return ok({ backgroundHex: hex !== null && HEX.test(hex) ? hex.toUpperCase() : null });
  }
}
