# ماژول‌ها — دروازه‌های آمادگی (ADR-0013)

قبل از طراحی و کدنویسی هر ماژول کلیدی، کلیات و امکانات آن با مالک و نقش‌های مرتبط تیم مرور و تأیید می‌شود. این پوشه برای هر ماژول یک «برگهٔ ماژول» دارد: `docs/modules/<module>/brief.md` (قالب: `_template/brief.md`).

## جریان کار هر ماژول

```
برگهٔ ماژول (PO پیش‌نویس می‌کند)
  → G1 دامنه و امکانات (مالک + PO + CTO [+ product-designer])     ← تأیید مالک در برگه ثبت می‌شود
  → طراحی (معمار، database-designer، طراح UI)
  → G2 طراحی (معمار + CTO + database-designer [+ ui-ux + security-tester])  ← مالک: خلاصه + تصمیم‌های لازم
  → برش‌های کد (backend/frontend) → QA → امنیت (سطح A) → QC
```

- **Definition of Ready:** بدون G1 تأییدشده طراحی شروع نمی‌شود؛ بدون G2 تأییدشده (یا دروازهٔ ترکیبی برای سطح B) هیچ کدی نوشته نمی‌شود.
- **تغییر در حین کدنویسی:** فقط همان تغییر یک مرور کوچک می‌گیرد و در «تاریخچهٔ تغییرات» برگه ثبت می‌شود.
- **شکل مرور با مالک:** خلاصهٔ فارسی، سؤال‌ها یکی‌یکی، و نمودار برای جریان‌های پیچیده.
- **موازی‌سازی:** برگهٔ ماژول بعدی در حین کدنویسی ماژول فعلی آماده می‌شود.
- **تمرکز بر تصمیم:** دروازه‌ها برای گرفتن تصمیم‌اند، نه مستندنویسی کامل؛ تصمیم‌های به‌راحتی برگشت‌پذیر عمداً به بعد موکول می‌شوند.

## سطح‌بندی

| سطح | دروازه‌ها | ماژول‌ها |
|---|---|---|
| **A** | G1 + G2 + بازبینی امنیتی | identity، sellers (مدیریت فروشنده)، certification، catalog (محصول، دسته‌بندی، Offer)، inventory، pricing (قیمت؛ ADR-0024 تصمیم ۳، G1 2026-10-07)، ordering، payments، commission-payouts، tax، agents (پرتال نماینده؛ G1 با استثنای حالت سرعت، 2026-11-06)، assistant (گفت‌وگوی خریدار؛ دروازه‌هایش فقط هستهٔ ۳ AI را می‌بندند، ADR-0019) |
| **B** | یک دروازهٔ ترکیبی | cart، shipping، notifications، search، content (CMS و بلاگ)، legal، promotions |
| **C** | فقط تأیید PO | reporting و قابلیت‌های P2 به بعد بدون اثر روی پول، اعتماد یا دادهٔ شخصی |

`platform/ai` کد پلتفرم است، نه ماژول: سند طراحی‌اش بخش‌به‌بخش با تأیید CTO و بازبینی security-tester تأیید می‌شود (ADR-0019 تصمیم ۶). ردیف ثبت وضعیت `assistant` با پیش‌نویس برگه‌اش اضافه می‌شود. سطح `pricing` طبق ADR-0024 تصمیم ۳ A است، چون صاحب پروژه قیمت ویژه و نگه‌داشتن جهش قیمت را برای راه‌اندازی نگه داشت؛ علی (cto) در مرور برگه پذیرفت و با G1 ثبت شد (2026-10-07).

**«مدیریت فروش»** یک ماژول واحد نیست: شامل ordering (سفارش)، commission-payouts (کمیسیون و تسویه)، promotions (تخفیف و کوپن) و reporting (گزارش فروش) است و هرکدام با سطح خودش از دروازه عبور می‌کند.

فاز ۱ (اسکلت فنی) فقط به تأیید CTO نیاز دارد.

## ثبت وضعیت ماژول‌ها

| ماژول | سطح | فاز PLAYBOOK | برگه | G1 | G2 |
|---|---|---|---|---|---|
| identity | A | ۲ | [`identity/brief.md`](identity/brief.md) | تأیید (2026-10-02) | تأیید (2026-10-03) |
| sellers | A | ۳ | [`sellers/brief.md`](sellers/brief.md) | تأیید (2026-10-03) | تأیید (2026-10-07) |
| certification | A | ۳ | [`certification/brief.md`](certification/brief.md) | تأیید (2026-10-03) | تأیید (2026-10-07) |
| catalog | A | ۳ | [`catalog/brief.md`](catalog/brief.md) | تأیید (2026-10-03) | تأیید (2026-10-07) |
| inventory | A | ۴ | [`inventory/brief.md`](inventory/brief.md) | تأیید (2026-10-07) | تأیید با شرط (2026-10-07، PR #43)؛ UI: در انتظار ux.md رضا |
| pricing | A | ۴ | [`pricing/brief.md`](pricing/brief.md) | تأیید (2026-10-07) | تأیید با شرط (2026-10-07، PR #44)؛ UI: در انتظار ux.md رضا |
| cart | B | ۴ | [`cart/brief.md`](cart/brief.md) | دروازهٔ ترکیبی، بخش دامنه: تأیید (2026-10-07) | بخش طراحی: تأیید با شرط (2026-10-07، PR #45)؛ UI: در انتظار ux.md رضا |
| ordering | A | ۵ | [`ordering/brief.md`](ordering/brief.md) | تأیید (2026-10-08) | — |
| payments | A | ۵ | [`payments/brief.md`](payments/brief.md) | تأیید (2026-10-08) | — |
| commission-payouts | A | ۵ | [`commission-payouts/brief.md`](commission-payouts/brief.md) | تأیید (2026-10-08) | — |
| agents | A | ۵ | [`agents/brief.md`](agents/brief.md) | تأیید (2026-11-06) | تأیید (2026-11-06) |
| wallet (کیف پول مشتری، اعتبار فروشگاهی) | A | بسته ۱: هستهٔ دفتر کل | [`wallet/notes.md`](wallet/notes.md) | بدون G1 (speed mode؛ تصمیم‌های مالک 2026-10-25 در یادداشت) | بدون G2 (speed mode) |
| reviews (نظرها و امتیازهای خریدار) | A | بسته ۱: هستهٔ بک‌اند | [`reviews/notes.md`](reviews/notes.md) | بدون G1 (speed mode؛ تصمیم‌های مالک 2026-10-26 در یادداشت) | بدون G2 (speed mode) |
| blog (پست‌های بلاگ، دسته و برچسب، سهمیهٔ فروشنده) | B | بسته ۱: هستهٔ بک‌اند | [`blog/notes.md`](blog/notes.md) | بدون G1 (speed mode؛ تصمیم‌ها در یادداشت) | بدون G2 (speed mode) |
| promotions (تخفیف‌ها و پروموشن‌ها) | A | بسته T1: موتور و دامنهٔ تخفیف | [`promotions/notes.md`](promotions/notes.md) | بدون G1 (speed mode) | بدون G2 (speed mode) |
| settings (تنظیمات قابل‌ویرایش بازار، مخزن مشترک) | A | بسته ۱: مخزن و List paging | [`settings/notes.md`](settings/notes.md) | بدون G1 (speed mode؛ تصمیم مالک 2026-11-01 و ADR-0042 در یادداشت) | بدون G2 (speed mode) |
| lists (کیت مشترک سوپر لیست: فیلترهای ذخیره‌شده) | B | فاز ۰ سوپر لیست | [`lists/notes.md`](lists/notes.md) | بدون G1 (speed mode؛ «ساخت» مالک 2026-11-15 و ADR-0049) | بدون G2 (speed mode) |
| dashboard (داشبورد پنل‌ها: شمارش صف کارها، ترکیب از facadeها) | C | ارتقای داشبورد، فاز ۱ | [`dashboard/notes.md`](dashboard/notes.md) | بدون G1 (speed mode؛ انتخاب گزینهٔ ب مالک 2026-11-22، ADR-0050) | بدون G2 (speed mode) |
| reporting (واقعیت‌ها و تجمیع روزانهٔ داشبوردها) | B | ارتقای داشبورد، گزینهٔ ب، فاز ۳ | [`reporting/notes.md`](reporting/notes.md) | بدون G1 (speed mode؛ انتخاب گزینهٔ ب مالک 2026-11-22) | بدون G2 (speed mode) |
| languages (زبان‌های خریدار هر بازار، ماژول زبان) | A | ساخت ماژول زبان، فاز ۳ | [`languages/notes.md`](languages/notes.md) | بدون G1 (speed mode؛ «ساخت» مالک 2026-12-05 و ADR-0057) | بدون G2 (speed mode) |
| memberships (طرح‌های عضویت فروشنده و حق‌ها، M1 کوچک بدون پرداخت؛ سازندهٔ پلن، ADR-0063) | A | ساخت دستیار فروشنده، فاز M | [`memberships/notes.md`](memberships/notes.md) | بدون G1 (speed mode؛ «ساخت» مالک 2026-12-07 برای دستیار فروشنده، تصمیم Q4 طرح دستیار) | بدون G2 (speed mode) |
| agents (بازاریاب‌ها: کد پیوستن، نرخ، ارجاع فروشگاه، سهم از فروش خالص، صورت‌حساب ماهانه، گفتگو) | A | ساخت ماژول بازاریاب‌ها، فاز ۰ (سند) | [`agents/notes.md`](agents/notes.md) | بدون G1 (speed mode؛ «ساخت» مالک 2026-12-13 و ADR-0045) | بدون G2 (speed mode؛ طرح داده `docs/design/data/agents.md`) |
| marketing (کمپین‌ها و تقویم مناسبت‌ها) | B | طرح مارکتینگ، PR 4.1 | [`marketing/notes.md`](marketing/notes.md) | بدون G1 (speed mode؛ «ساخت» مالک 2026-12-24) | بدون G2 (speed mode) |
| loyalty (دفتر امتیاز خریدار؛ فقط امتیاز را می‌شمارد، ADR-0065) | A | طرح مارکتینگ، PR 6.1 | [`loyalty/notes.md`](loyalty/notes.md) | بدون G1 (speed mode؛ «ساخت» مالک 2026-12-24) | بدون G2 (speed mode) |
| tax | A | ۵ | [`tax/brief.md`](tax/brief.md) | تأیید (2026-10-08) | — |
| shipping | B | ۵ (فقط SHP-01) و ۶ | [`shipping/brief.md`](shipping/brief.md) | دروازهٔ ترکیبی، بخش دامنه: تأیید محصولی برای SHP-01 (2026-10-08)؛ بقیهٔ ماژول فاز ۶ | بخش طراحی: در انتظار |
| notifications | B | ۶ | — | — | — |
| search | B | ۶ | — | — | — |
| content (CMS، بلاگ) | B | قبل از راه‌اندازی | — | — | — |
| legal | B | قبل از راه‌اندازی | — | — | — |
| promotions | B | P2 | — | — | — |
| reporting | C | P2/P3 | — | — | — |

وضعیت‌ها: `—` شروع‌نشده، `پیش‌نویس`، `در مرور`، `تأیید (تاریخ)`.

## دروازه‌های فاز (Phase gates)

تأیید CTO برای هر فاز اینجا ثبت می‌شود (ADR-0015 تصمیم ۶).

| فاز | تأییدکننده | تاریخ | تصمیم | شرط‌ها | مرجع |
|---|---|---|---|---|---|
| ۱ — اسکلت فنی | Ali (cto) | 2026-10-01 | تأیید — فاز بسته شد | شرط‌ها برآورده شد: CI سبز و اجرای `docker compose up -d` و `pnpm verify` روی دستگاه صاحب پروژه (به گزارش صاحب پروژه)، تأیید ADR-0015 و ADR-0016 با تصمیم صاحب پروژه، دروازهٔ نهایی QC (Bagher) و ارزیابی پایان فاز (Javad). موارد منتقل‌شده به فاز ۲ در `docs/reviews/phase-1.md` و جدول ADR-0015 | ADR-0014، ADR-0015، ADR-0016، `docs/reviews/phase-1.md` |
