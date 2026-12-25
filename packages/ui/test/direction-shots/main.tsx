import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  AppShell,
  AuthLayout,
  BackLink,
  Badge,
  Button,
  ChoiceChips,
  DonutChart,
  FunnelChart,
  Gauge,
  Icon,
  LineAreaChart,
  ListPagination,
  Menu,
  Popover,
  RevisionCard,
  SegmentedControl,
  SettingsHub,
  Sidebar,
  SidePanel,
  StackedBarChart,
  StatCard,
  SuperTable,
  SwitchRow,
  Tabs,
  TextField,
  Topbar,
  toast,
} from '../../src/index.ts';
import { NavBadgePill } from '../../src/shell/nav-badges.tsx';
import '../../src/styles.css';

// The kit on one page, in any panel language and in both directions (not part of CI; see README.md).
// `?lang=fa` picks the language, `&page=auth|drawer|toast` another screen, `&theme=dark` the theme.
const q = new URLSearchParams(location.search);
const lang = q.get('lang') ?? 'en';
const page = q.get('page') ?? 'board';
const rtl = lang === 'fa' || lang === 'ar';
document.documentElement.lang = lang;
document.documentElement.dir = rtl ? 'rtl' : 'ltr';
if (q.get('theme') === 'dark') document.documentElement.dataset.theme = 'dark';
const say = (en: string, fa: string) => (lang === 'fa' ? fa : en);

/** One line per language, with a Latin name and an amount in it. */
const SAMPLE: Record<string, string> = {
  en: 'The new order of Mondapac is ready, total $1,234.50.',
  fa: 'سفارش تازهٔ Mondapac آماده است، جمع \u2066$1,234.50\u2069.',
  ar: 'الطلب الجديد من Mondapac جاهز، المجموع \u2066$1,234.50\u2069.',
  hi: 'Mondapac का नया ऑर्डर तैयार है, कुल $1,234.50।',
  ru: 'Новый заказ Mondapac готов, итого $1,234.50.',
  el: 'Η νέα παραγγελία Mondapac είναι έτοιμη, σύνολο $1,234.50.',
  zh: 'Mondapac 的新订单已准备好，总计 $1,234.50。直 骨 今',
  ja: 'Mondapac の新しい注文の準備ができました。合計 $1,234.50。直 骨 今',
  ko: 'Mondapac 새 주문이 준비되었습니다. 합계 $1,234.50.',
};

const money = (value: number) => `$${value.toLocaleString('en')}.00`;
const day = (n: number) => say(`${n} Dec`, `${n} دسامبر`);
const chart = {
  viewAsTable: say('View as table', 'نمایش جدول'),
  viewAsChart: say('View as chart', 'نمایش نمودار'),
  dateColumn: say('Date', 'تاریخ'),
  categoryColumn: say('Category', 'دسته'),
  valueColumn: say('Sales', 'فروش'),
  shareColumn: say('Share', 'سهم'),
};
const points = [420, 380, 510, 640, 600, 720, 690].map((value, i) => ({
  label: day(19 + i),
  value,
}));
const names = [say('Fruit', 'میوه'), say('Meat', 'گوشت'), say('Bakery', 'نان و شیرینی')];
const rows = [
  { id: 'ORD-1042', shop: 'Sunny Farm', total: '$1,234.50', change: '-$5.00' },
  { id: 'ORD-1043', shop: say('Basket', 'سبد خرید'), total: '$86.00', change: '+$12.00' },
];

function Controls() {
  const [segment, setSegment] = useState('week');
  const [chip, setChip] = useState('all');
  const [on, setOn] = useState(true);
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      <SegmentedControl
        label={say('Period', 'دوره')}
        value={segment}
        options={[
          { value: 'day', label: say('Day', 'روز') },
          { value: 'week', label: say('Week', 'هفته') },
          { value: 'month', label: say('Month', 'ماه') },
        ]}
        onChange={setSegment}
      />
      <ChoiceChips
        label={say('Show', 'نمایش')}
        value={chip}
        options={[
          { value: 'all', label: say('All', 'همه') },
          { value: 'open', label: say('Open', 'باز') },
        ]}
        onChange={setChip}
      />
      <TextField label={say('Page address', 'نشانی صفحه')} prefix="/go/" defaultValue="winter" />
      <TextField label={say('Shop name', 'نام فروشگاه')} defaultValue={say('Basket', 'سبد')} />
      <SwitchRow
        label={say('Searchable', 'قابل جست‌وجو')}
        help={say('Buyers find it in search.', 'خریدار آن را در جست‌وجو می‌بیند.')}
        checked={on}
        onCheckedChange={setOn}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Popover label={say('Filter', 'فیلتر')} icon="sliders">
          {() => <p className="p-3">{SAMPLE[lang]}</p>}
        </Popover>
        <Menu
          label={say('More', 'بیشتر')}
          text={say('More', 'بیشتر')}
          align="end"
          items={[{ id: 'a', label: say('Export', 'خروجی'), onSelect: () => undefined }]}
        />
        <NavBadgePill count={120} tone="critical" />
        <Badge tone="attention">{say('Late', 'دیر')}</Badge>
        <Icon name="log-out" />
        <Icon name="chevron-left" />
        <Icon name="chevron-right" />
      </div>
    </div>
  );
}

function Board() {
  const [tab, setTab] = useState('orders');
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-col gap-6">
      <BackLink href="#" label={say('All orders', 'همهٔ سفارش‌ها')} />
      <p className="text-lg font-semibold">{SAMPLE[lang]}</p>
      <p>{SAMPLE[lang]}</p>
      <Tabs
        label={say('Views', 'نماها')}
        activeId={tab}
        onSelect={setTab}
        items={['orders', 'returns', 'payouts', 'messages', 'reviews', 'coupons'].map((id, i) => ({
          id,
          label: say(
            ['Orders', 'Returns', 'Payouts', 'Messages', 'Reviews', 'Coupons'][i] ?? '',
            ['سفارش‌ها', 'مرجوعی‌ها', 'پرداخت‌ها', 'پیام‌ها', 'نظرها', 'کوپن‌ها'][i] ?? '',
          ),
        }))}
      />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <StatCard
          icon="chart"
          label={say('Net sales', 'فروش خالص')}
          value="-$1,234.50"
          scope={say('Last 7 days', '7 روز گذشته')}
          href="#"
          delta={{
            value: '+12.4%',
            direction: 'up',
            sentiment: 'good',
            comparedWith: say('vs previous 7 days', 'نسبت به 7 روز قبل'),
          }}
          sparkline={[3, 5, 4, 7, 9]}
        />
        <Gauge
          label={say('Goal', 'هدف')}
          value={62}
          display="62%"
          caption={say('of $5,000', 'از \u2066$5,000\u2069')}
          emptyLabel=""
        />
        <FunnelChart
          title={say('Order flow', 'مسیر سفارش')}
          steps={[
            { id: 'a', label: say('Placed', 'ثبت'), value: 900, display: '900' },
            { id: 'b', label: say('Paid', 'پرداخت'), value: 4, display: '4' },
          ]}
          labels={{
            ...chart,
            stepColumn: say('Step', 'مرحله'),
            conversionColumn: say('Conversion', 'تبدیل'),
            notEnoughData: '',
            empty: '',
          }}
        />
      </div>
      <LineAreaChart
        title={say('Sales per day', 'فروش روزانه')}
        points={points}
        seriesLabel={say('Sales', 'فروش')}
        formatValue={money}
        labels={chart}
      />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <StackedBarChart
          title={say('Sales by category', 'فروش هر دسته')}
          series={names.map((label, i) => ({ id: String(i), label }))}
          points={points.map(({ label, value }) => ({
            label,
            values: { 0: value, 1: value / 2, 2: value / 4 },
          }))}
          formatValue={money}
          otherLabel={say('Other', 'دیگر')}
          totalLabel={say('Total', 'جمع')}
          labels={chart}
        />
        <DonutChart
          title={say('Share by category', 'سهم هر دسته')}
          segments={names.map((label, i) => ({ id: String(i), label, value: 600 / (i + 1) }))}
          formatValue={money}
          otherLabel={say('Other', 'دیگر')}
          totalLabel={say('Total', 'جمع')}
          labels={chart}
        />
      </div>
      <SuperTable
        caption={say('Orders', 'سفارش‌ها')}
        rows={rows}
        rowId={(row) => row.id}
        rowName={(row) => row.id}
        columns={[
          { id: 'id', header: say('Order', 'سفارش'), primary: true, cell: (row) => row.id },
          { id: 'shop', header: say('Shop', 'فروشگاه'), cell: (row) => <bdi>{row.shop}</bdi> },
          { id: 'total', header: say('Total', 'جمع'), numeric: true, cell: (row) => row.total },
          {
            id: 'change',
            header: say('Change', 'تغییر'),
            numeric: true,
            cell: (row) => <bdi>{row.change}</bdi>,
          },
        ]}
        empty={null}
      />
      <ListPagination
        mode="pages"
        page={2}
        pageSize={25}
        pageSizes={[25, 50]}
        total={120}
        maxRows={10000}
        range={say('26 to 50 of 120', '26 تا 50 از 120')}
        labels={{
          rowsPerPage: say('Rows per page', 'ردیف در صفحه'),
          previous: say('Previous', 'قبلی'),
          next: say('Next', 'بعدی'),
          pages: say('Pages', 'صفحه‌ها'),
          page: (n) => say(`Page ${n}`, `صفحهٔ ${n}`),
          narrowTitle: '',
          narrowBody: '',
        }}
        onPage={() => undefined}
        onPageSize={() => undefined}
      />
      <Controls />
      <ul className="flex flex-col gap-2">
        <RevisionCard
          title={say('Revision 2', 'نسخهٔ 2')}
          summary={say('3 values added', '3 مقدار اضافه شد')}
          meta={
            <>
              <bdi>Sara K.</bdi> · <bdi>{say('18 Dec 2026', '18 دسامبر 2026')}</bdi>
            </>
          }
          open={open}
          onToggle={() => setOpen(!open)}
        />
      </ul>
      <SettingsHub
        groups={[
          {
            group: { id: 'g', labelKey: say('Store', 'فروشگاه'), icon: 'store' },
            links: [
              {
                link: {
                  id: 'h',
                  labelKey: say('Opening hours', 'ساعت کار'),
                  descriptionKey: say('When you are open.', 'زمان باز بودن فروشگاه.'),
                  href: '#',
                },
                viewOnly: true,
              },
            ],
          },
        ]}
        label={(key) => key}
        labels={{ viewOnly: say('View only', 'فقط دیدن') }}
      />
    </div>
  );
}

const nav = (id: string, en: string, fa: string, group?: string) =>
  ({
    id,
    labelKey: say(en, fa),
    icon: 'receipt',
    href: '#',
    ...(group === undefined ? {} : { group }),
  }) as const;

function Shell() {
  return (
    <AppShell
      sidebar={
        <Sidebar
          panelName="Mondapac"
          activeId="orders"
          label={(key) => key}
          items={[
            nav('home', 'Home', 'خانه'),
            nav('orders', 'Orders', 'سفارش‌ها', 'sales'),
            nav('returns', 'Returns', 'مرجوعی‌ها', 'sales'),
          ]}
          groups={[{ id: 'sales', labelKey: say('Sales', 'فروش'), icon: 'chart' }]}
        />
      }
      topbar={
        <Topbar
          pageTitle={say('Orders', 'سفارش‌ها')}
          trail={[{ label: say('Sales', 'فروش'), href: '#' }]}
          trailLabel={say('Path', 'مسیر')}
          actions={<Button size="sm">{say('Export', 'خروجی')}</Button>}
        />
      }
      labels={{
        menu: say('Menu', 'منو'),
        close: say('Close', 'بستن'),
        more: say('More', 'بیشتر'),
        main: say('Main', 'اصلی'),
        collapse: say('Collapse', 'جمع کردن'),
        expand: say('Expand', 'باز کردن'),
        toasts: { region: say('Notices', 'پیام‌ها'), close: say('Close', 'بستن') },
      }}
    >
      <Board />
      <SidePanel
        open={page === 'drawer'}
        onClose={() => undefined}
        title={say('Order details', 'جزئیات سفارش')}
        closeLabel={say('Close', 'بستن')}
      >
        <p>{SAMPLE[lang]}</p>
      </SidePanel>
    </AppShell>
  );
}

if (page === 'toast')
  setTimeout(() => toast.success(say('Order saved.', 'سفارش ذخیره شد.'), { duration: 60_000 }), 50);

createRoot(document.getElementById('root')!).render(
  page === 'auth' ? (
    <AuthLayout
      panel="admin"
      badge={say('Admin', 'ادمین')}
      title={say('Sign in', 'ورود')}
      marketName="Mondapac"
      supportLine={say('Need help? Write to us.', 'کمک لازم دارید؟ به ما بنویسید.')}
      showcaseTitle={say('One panel for the whole market.', 'یک پنل برای همهٔ بازار.')}
      showcaseCards={[]}
    >
      <TextField label={say('Email', 'ایمیل')} type="email" defaultValue="ada@example.com" />
      <TextField
        label={say('Password', 'گذرواژه')}
        type="password"
        defaultValue="Pass123!"
        showLabel={say('Show', 'نمایش')}
        hideLabel={say('Hide', 'پنهان')}
      />
    </AuthLayout>
  ) : (
    <Shell />
  ),
);
