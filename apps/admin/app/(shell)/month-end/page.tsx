import { getTranslations } from 'next-intl/server';
import { MonthEndListView } from '../../../src/month-end/month-end-list.tsx';
import { renderMonthEnd } from '../../../src/month-end/page-frame.tsx';
import { MONTH_ENDS_PATH, type MonthEndList } from '../../../src/month-end/types.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('month-end.title') };
}

/** Accounting > Month end (reporting, accounting 3.2): the package of every ended month. */
export default async function MonthEndPage({
  searchParams,
}: {
  readonly searchParams: Promise<Readonly<Record<string, string | string[] | undefined>>>;
}) {
  const { year } = await searchParams;
  const asked = typeof year === 'string' && /^20[0-9]{2}$/.test(year) ? `?year=${year}` : '';
  return renderMonthEnd<MonthEndList>(`${MONTH_ENDS_PATH}${asked}`, 'list', (list, props) => (
    <MonthEndListView list={list} {...props} />
  ));
}
