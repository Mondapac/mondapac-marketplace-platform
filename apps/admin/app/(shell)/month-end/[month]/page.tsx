import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { MonthEndDetailView } from '../../../../src/month-end/month-end-detail.tsx';
import { renderMonthEnd } from '../../../../src/month-end/page-frame.tsx';
import { MONTH, MONTH_ENDS_PATH, type MonthEndDetail } from '../../../../src/month-end/types.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('month-end.title') };
}

/** One month of Accounting > Month end: its figures, versions and what changed. */
export default async function MonthEndMonthPage({
  params,
}: {
  readonly params: Promise<{ readonly month: string }>;
}) {
  const { month } = await params;
  if (!MONTH.test(month)) notFound();
  return renderMonthEnd<MonthEndDetail>(`${MONTH_ENDS_PATH}/${month}`, 'month', (detail, props) => (
    <MonthEndDetailView detail={detail} {...props} />
  ));
}
