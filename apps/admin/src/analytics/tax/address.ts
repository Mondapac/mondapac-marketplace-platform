import { periodQuery, type PeriodSelection } from '../../dashboard/kpi-range.ts';
import { analyticsHref } from '../pages.ts';
import { TAX_PERIODS, type TaxSelection } from './types.ts';

type Params = Readonly<Record<string, string | string[] | undefined>>;

const one = (value: string | string[] | undefined): string =>
  (Array.isArray(value) ? value[0] : value) ?? '';

/** The period of the address; null when it names none of this page's: the Tax settings then say. */
export function taxSelectionOf(params: Params): TaxSelection | null {
  const period = one(params['period']);
  if (period === 'custom')
    return { id: 'custom', from: one(params['from']), to: one(params['to']) };
  const preset = TAX_PERIODS.find((id) => id === period);
  return preset === undefined ? null : { id: preset };
}

export const taxHref = (selection: PeriodSelection<string>): string =>
  `${analyticsHref('tax')}?${periodQuery(selection).toString()}`;
