// The languages of the documentation. English is written first and lives at the root; a translation
// lives in a folder with the name of its language (`fa/seller/...`). A page without a translation is
// shown in English inside the menu of the other language.
// docs: developers/working/translate-a-page
import { FA } from './nav/fa.mjs';

export const ENGLISH = 'en';

/** For Starlight. */
export const LOCALES = {
  root: { label: 'English', lang: ENGLISH },
  fa: { label: 'فارسی', lang: 'fa', dir: 'rtl' },
};

/** The languages beside English; each is also the name of a folder of src/content/docs. */
export const TRANSLATIONS = Object.keys(LOCALES).filter((name) => name !== 'root');

const NAMES = { fa: FA };

export const languageOf = (pathname) => {
  const first = pathname.split('/')[1];
  return TRANSLATIONS.includes(first) ? first : ENGLISH;
};

/** The address of the English page: `/fa/seller/` is `/seller/`. */
export const englishPath = (pathname) =>
  languageOf(pathname) === ENGLISH ? pathname : pathname.replace(/^\/[^/]+/, '') || '/';

export const localPath = (pathname, language) =>
  language === ENGLISH ? pathname : `/${language}${pathname}`;

/** The name of a guide or of a menu group; English when it has no translation yet. */
export const nameIn = (label, language) => NAMES[language]?.[label] ?? label;

/** Names without a translation, for the check. */
export const unnamed = (labels, language) => labels.filter((label) => !NAMES[language]?.[label]);

const DAY = { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' };

/** The words of the site itself, outside the pages. */
const TEXTS = {
  en: {
    home: 'Home',
    guides: 'Guides',
    generated: 'This page is made from the code at every build.',
    checked: (day) => `Checked against the platform on ${day.toLocaleDateString('en-AU', DAY)}.`,
    openPicture: 'Open the picture in full size',
    off: 'Off by default',
    offText: 'This feature is built, but it is not switched on yet.',
    switch: 'Switch',
    where: 'Where',
    before: 'Before you switch it on',
    cards: {
      seller: 'Open your store, add products, handle orders and get paid.',
      buyer: 'Create an account, find products, pay, and follow your order.',
      admin: 'The daily work of the Mondapac team, page by page.',
      'buyer-site': 'What a buyer sees, and which setting decides it.',
      developers: 'Run the platform on your computer, understand it and change it.',
      api: 'Every endpoint of the API, made from the code.',
      words: 'Short meanings with an example: offer, pickup code, payout and more.',
    },
  },
  fa: {
    home: 'خانه',
    guides: 'راهنماها',
    generated: 'این صفحه در هر بار ساخت سایت از روی کد ساخته می‌شود.',
    checked: (day) =>
      `نسخهٔ انگلیسی این صفحه در ${day.toLocaleDateString('fa-IR-u-ca-gregory-nu-latn', DAY)} با پلتفرم مقایسه شده است.`,
    openPicture: 'باز کردن عکس در اندازهٔ کامل',
    behind: 'نسخهٔ انگلیسی این صفحه پس از ترجمه تغییر کرده است.',
    readEnglish: 'دیدن نسخهٔ انگلیسی',
    pictures: 'عکس‌های این صفحه از نسخهٔ انگلیسی هستند.',
    off: 'به‌طور پیش‌فرض خاموش',
    offText: 'این قابلیت ساخته شده، اما هنوز روشن نشده است.',
    switch: 'کلید',
    where: 'کجا',
    before: 'پیش از روشن کردن',
    cards: {
      seller:
        'فروشگاه خود را باز کنید، محصول اضافه کنید، سفارش‌ها را انجام دهید و پولتان را بگیرید.',
      buyer: 'حساب کاربری بسازید، محصول پیدا کنید، پرداخت کنید و سفارش خود را دنبال کنید.',
      admin: 'کار روزانهٔ تیم Mondapac، صفحه به صفحه.',
      'buyer-site': 'خریدار چه می‌بیند و کدام تنظیم آن را تعیین می‌کند.',
      developers: 'پلتفرم را روی کامپیوتر خود اجرا کنید، آن را بشناسید و تغییر دهید. (انگلیسی)',
      api: 'همهٔ نشانی‌های API، ساخته‌شده از روی کد. (انگلیسی)',
      words: 'معنی کوتاه واژه‌ها با یک مثال: پیشنهاد فروش، کد تحویل، پرداخت به فروشنده و بیشتر.',
    },
  },
};
export const textsOf = (pathname) => TEXTS[languageOf(pathname)];
