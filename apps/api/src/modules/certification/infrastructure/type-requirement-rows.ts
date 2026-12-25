import type { MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  REQUIREMENT_KINDS,
  type RequirementKind,
  type TypeRequirement,
} from '../domain/type-requirement';

// The rows of a type revision's requirements (data design 3.3a), shared by the repositories that
// write a revision (admin registry, seed) and those that read one (admin registry, seller catalog).

/** The `include` of a revision that {@link toRequirements} reads. */
export const REQUIREMENTS_INCLUDE = {
  orderBy: { position: 'asc' },
  include: { texts: true, choices: { orderBy: { position: 'asc' }, include: { labels: true } } },
} as const;

export interface RequirementRow {
  readonly requirementKey: string;
  readonly kind: string;
  readonly required: boolean;
  readonly texts: readonly { locale: string; title: string; help: string | null }[];
  readonly choices: readonly {
    choiceKey: string;
    labels: readonly { locale: string; label: string }[];
  }[];
}

const byLocale = (a: { locale: string }, b: { locale: string }): number =>
  a.locale.localeCompare(b.locale);

/** The requirements in their order. An unknown kind is a fault and throws (fail closed). */
export function toRequirements(rows: readonly RequirementRow[]): readonly TypeRequirement[] {
  return rows.map((row) => {
    if (!(REQUIREMENT_KINDS as readonly string[]).includes(row.kind)) {
      throw new Error('certification type requirement has an invalid kind');
    }
    return {
      key: row.requirementKey,
      kind: row.kind as RequirementKind,
      required: row.required,
      locales: Object.fromEntries(
        [...row.texts].sort(byLocale).map((t) => [t.locale, { title: t.title, help: t.help }]),
      ),
      choices: row.choices.map((choice) => ({
        key: choice.choiceKey,
        labels: Object.fromEntries(
          [...choice.labels].sort(byLocale).map((l) => [l.locale, l.label]),
        ),
      })),
    };
  });
}

/** Inserts the requirements of a revision, in the unit that inserted the revision (3.20). */
export async function insertRequirements(
  prisma: PrismaService,
  market: MarketContext,
  typeRevisionId: string,
  requirements: readonly TypeRequirement[],
): Promise<void> {
  if (requirements.length === 0) return;
  const tx = prisma.tx(market);
  const scope = { marketId: market.marketId, tenantId: market.tenantId, typeRevisionId };
  await tx.certificationTypeRequirement.createMany({
    data: requirements.map((requirement, i) => ({
      ...scope,
      requirementKey: requirement.key,
      kind: requirement.kind,
      required: requirement.required,
      position: i + 1,
    })),
  });
  await tx.certificationTypeRequirementText.createMany({
    data: requirements.flatMap((requirement) =>
      Object.entries(requirement.locales).map(([locale, text]) => ({
        ...scope,
        requirementKey: requirement.key,
        locale,
        title: text.title,
        help: text.help,
      })),
    ),
  });
  const choices = requirements.flatMap((requirement) =>
    requirement.choices.map((choice, i) => ({
      requirementKey: requirement.key,
      choiceKey: choice.key,
      position: i + 1,
      labels: choice.labels,
    })),
  );
  if (choices.length === 0) return;
  await tx.certificationTypeRequirementChoice.createMany({
    data: choices.map(({ requirementKey, choiceKey, position }) => ({
      ...scope,
      requirementKey,
      choiceKey,
      position,
    })),
  });
  await tx.certificationTypeRequirementChoiceLabel.createMany({
    data: choices.flatMap(({ requirementKey, choiceKey, labels }) =>
      Object.entries(labels).map(([locale, label]) => ({
        ...scope,
        requirementKey,
        choiceKey,
        locale,
        label,
      })),
    ),
  });
}
