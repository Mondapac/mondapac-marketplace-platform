import { ApiProperty } from '@nestjs/swagger';
import type { MonthEndList } from '../application/use-cases/list-month-ends.use-case';
import type { MonthEndDetail, MonthEndRow } from '../application/use-cases/view-month-end.use-case';
import type { MonthEndLine } from '../domain/month-end-figures';
import { MONTH_END_PARTS } from '../domain/month-end-figures';
import { MONTH_END_FAILURES, type MonthEndPackage } from '../domain/month-end-package';

const NULLABLE_TEXT = { type: String, nullable: true } as const;
const AMOUNT = 'Minor units of `currency` (money) or a number (count), as text; null: not known';

export class MonthEndLineBody {
  @ApiProperty({ example: 'sales.goods' }) line!: string;
  @ApiProperty({ enum: ['money', 'count'] }) unit!: 'money' | 'count';
  @ApiProperty({ description: 'ISO 4217; empty for a count' }) currency!: string;
  @ApiProperty({ ...NULLABLE_TEXT, description: AMOUNT }) value!: string | null;
}

export class MonthEndChangeBody {
  @ApiProperty() line!: string;
  @ApiProperty({ enum: ['money', 'count'] }) unit!: 'money' | 'count';
  @ApiProperty() currency!: string;
  @ApiProperty({ description: 'Whether the version before has the line' }) wasThere!: boolean;
  @ApiProperty({ description: 'Whether this version has the line' }) isThere!: boolean;
  @ApiProperty({ ...NULLABLE_TEXT, description: AMOUNT }) before!: string | null;
  @ApiProperty({ ...NULLABLE_TEXT, description: AMOUNT }) after!: string | null;
  @ApiProperty({ ...NULLABLE_TEXT, description: AMOUNT }) difference!: string | null;
}

export class MonthEndChangesBody {
  @ApiProperty({ type: [MonthEndChangeBody] }) lines!: MonthEndChangeBody[];
  @ApiProperty({ enum: MONTH_END_PARTS, isArray: true, description: 'Parts whose rows changed' })
  parts!: string[];
}

export class MonthEndVersionBody {
  @ApiProperty() version!: number;
  @ApiProperty({ description: 'When it was made: later changes are not in it' }) madeAt!: string;
  @ApiProperty({ description: 'False: the worker made it by itself' }) byAdmin!: boolean;
  @ApiProperty({ description: 'Something of the month was not known yet' }) incomplete!: boolean;
  @ApiProperty({ description: 'Size of the zip' }) bytes!: number;
  @ApiProperty({ ...NULLABLE_TEXT, description: 'When the file was deleted; null: it is there' })
  purgedAt!: string | null;
}

export class MonthEndRequestBody {
  @ApiProperty({ enum: ['waiting', 'ready', 'unchanged', 'failed'] }) state!: string;
  @ApiProperty() requestedAt!: string;
  @ApiProperty(NULLABLE_TEXT) finishedAt!: string | null;
  @ApiProperty({ enum: MONTH_END_FAILURES, nullable: true }) failure!: string | null;
}

export class MonthEndRowBody {
  @ApiProperty({ example: '2026-11' }) month!: string;
  @ApiProperty({ type: MonthEndVersionBody, nullable: true }) latest!: MonthEndVersionBody | null;
  @ApiProperty({ type: MonthEndRequestBody, nullable: true, description: 'The last request' })
  lastRequest!: MonthEndRequestBody | null;
  @ApiProperty({
    type: [MonthEndLineBody],
    description: 'Goods sold and the seller balances at the end of the month, one line a currency',
  })
  highlights!: MonthEndLineBody[];
}

export class MonthEndListBody {
  @ApiProperty() currency!: string;
  @ApiProperty() timeZone!: string;
  @ApiProperty() year!: number;
  @ApiProperty({ type: [Number] }) years!: number[];
  @ApiProperty({ type: [MonthEndRowBody] }) months!: MonthEndRowBody[];
}

export class MonthEndDetailBody {
  @ApiProperty() month!: string;
  @ApiProperty() currency!: string;
  @ApiProperty() timeZone!: string;
  @ApiProperty({ type: MonthEndRequestBody, nullable: true })
  lastRequest!: MonthEndRequestBody | null;
  @ApiProperty({ type: [MonthEndVersionBody], description: 'Newest first' })
  versions!: MonthEndVersionBody[];
  @ApiProperty({ type: [MonthEndLineBody], description: 'The summary of the newest version' })
  lines!: MonthEndLineBody[];
  @ApiProperty({ type: MonthEndChangesBody, nullable: true, description: 'Null: one version only' })
  changes!: MonthEndChangesBody | null;
}

export class MonthEndCreatedBody {
  @ApiProperty({ description: 'False: one of the month was waiting already' }) created!: boolean;
}

/** The lines the list of months shows. */
const HIGHLIGHTS: readonly string[] = ['sales.goods', 'seller-balances.closing'];

const lineBody = ({ line, unit, currency, value }: MonthEndLine): MonthEndLineBody => ({
  ...{ line, unit, currency },
  value: value?.toString() ?? null,
});

function versionBody(one: MonthEndPackage): MonthEndVersionBody[] {
  const { version, file, figures, finishedAt } = one;
  if (version === null || file === null || figures === null || finishedAt === null) return [];
  return [
    {
      ...{ version, bytes: file.bytes, incomplete: figures.incomplete },
      madeAt: finishedAt.toString(),
      byAdmin: one.requestedBy !== null,
      purgedAt: one.purgedAt?.toString() ?? null,
    },
  ];
}

const requestBody = (one: MonthEndPackage | null): MonthEndRequestBody | null =>
  one === null
    ? null
    : {
        ...{ state: one.state, failure: one.failure },
        requestedAt: one.requestedAt.toString(),
        finishedAt: one.finishedAt?.toString() ?? null,
      };

const rowBody = ({ month, latest, lastRequest }: MonthEndRow): MonthEndRowBody => ({
  month,
  latest: latest === null ? null : (versionBody(latest)[0] ?? null),
  lastRequest: requestBody(lastRequest),
  highlights: (latest?.figures?.lines ?? [])
    .filter(({ line }) => HIGHLIGHTS.includes(line))
    .map(lineBody),
});

export const monthEndListBody = ({ months, years, ...list }: MonthEndList): MonthEndListBody => ({
  ...list,
  years: [...years],
  months: months.map(rowBody),
});

export const monthEndDetailBody = (detail: MonthEndDetail): MonthEndDetailBody => ({
  ...{ month: detail.month, currency: detail.currency, timeZone: detail.timeZone },
  lastRequest: requestBody(detail.lastRequest),
  versions: detail.versions.flatMap(versionBody),
  lines: (detail.latest?.figures?.lines ?? []).map(lineBody),
  changes:
    detail.changes === null
      ? null
      : {
          parts: [...detail.changes.parts],
          lines: detail.changes.lines.map(
            ({ line, unit, currency, before, after, difference }) => ({
              ...{ line, unit, currency },
              wasThere: before !== undefined,
              isThere: after !== undefined,
              before: before?.toString() ?? null,
              after: after?.toString() ?? null,
              difference: difference?.toString() ?? null,
            }),
          ),
        },
});
