import { Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  AppearanceLookRecord,
  AppearanceLookStore,
} from '../application/ports/appearance-look.store';
import {
  DEFAULT_LOOK,
  ON_ACCENT_CHOICES,
  PALETTE_ROLES,
  isCustomCode,
  isHexColour,
  normalisePaletteName,
  type AppearanceLook,
  type CornerStyle,
  type CustomPalette,
  type TextSizeStep,
} from '../domain/appearance-look';

/**
 * A palette read back from the JSON column, or nothing: the colours reach a style attribute on the
 * buyer site, so a row written outside the use case (hand edit, old bug) must not get through.
 */
function sound(raw: unknown): CustomPalette[] {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return [];
  const p = raw as Record<string, unknown>;
  const c = p['colors'];
  if (typeof c !== 'object' || c === null) return [];
  const colors = c as Record<string, unknown>;
  const name = typeof p['name'] === 'string' ? normalisePaletteName(p['name']) : false;
  if (
    !isCustomCode(p['code']) ||
    name === false ||
    typeof p['archived'] !== 'boolean' ||
    !PALETTE_ROLES.every((role) => isHexColour(colors[role])) ||
    !(ON_ACCENT_CHOICES as readonly unknown[]).includes(colors['onAccent'])
  ) {
    return [];
  }
  return [{ ...(p as unknown as CustomPalette), name }];
}

const toDate = (instant: { readonly epochMilliseconds: number }): Date =>
  new Date(instant.epochMilliseconds);

/**
 * {@link AppearanceLookStore} on `storefront.appearance_settings` (migration
 * `20261217120000_storefront_appearance_look`). Every statement goes through
 * `PrismaService.tx(market)` with `marketId` at the top level of `where`; rows are inserted once.
 */
export class PrismaAppearanceLookStore implements AppearanceLookStore {
  constructor(private readonly prisma: PrismaService) {}

  async latest(market: MarketContext): Promise<AppearanceLookRecord | null> {
    const row = await this.prisma.tx(market).storefrontAppearanceSettings.findFirst({
      where: { marketId: market.marketId },
      orderBy: { version: 'desc' },
    });
    if (row === null) return null;
    const look: AppearanceLook = {
      defaultPalette: row.defaultPalette,
      buyerChoice: row.buyerChoice,
      buyerPalettes: row.buyerPalettes,
      customPalettes: Array.isArray(row.customPalettes)
        ? row.customPalettes.flatMap(sound)
        : DEFAULT_LOOK.customPalettes,
      corners: row.corners as CornerStyle,
      textSize: row.textSize as TextSizeStep,
      fonts: {
        enHeading: row.fontEnHeading,
        enBody: row.fontEnBody,
        fa: row.fontFa,
        ar: row.fontAr,
      },
      languagePicker: row.languagePicker,
      pickerLanguages: row.pickerLanguages,
    };
    return {
      version: row.version,
      look,
      changedAt: Temporal.Instant.fromEpochMilliseconds(row.changedAt.getTime()),
    };
  }

  async append(
    market: MarketContext,
    record: Parameters<AppearanceLookStore['append']>[1],
  ): Promise<boolean> {
    const l = record.look;
    const created = await this.prisma.tx(market).storefrontAppearanceSettings.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          version: record.version,
          defaultPalette: l.defaultPalette,
          buyerChoice: l.buyerChoice,
          buyerPalettes: [...l.buyerPalettes],
          customPalettes: l.customPalettes as unknown as object[],
          corners: l.corners,
          textSize: l.textSize,
          fontEnHeading: l.fonts.enHeading,
          fontEnBody: l.fonts.enBody,
          fontFa: l.fonts.fa,
          fontAr: l.fonts.ar,
          languagePicker: l.languagePicker,
          pickerLanguages: [...l.pickerLanguages],
          changedAt: toDate(record.changedAt),
          changedBy: record.changedBy,
        },
      ],
      skipDuplicates: true,
    });
    return created.count === 1;
  }
}
