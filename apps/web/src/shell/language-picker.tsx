'use client';

import { isRefreshHeld } from '@mondapac/ui/safe-refresh';
import { platformLanguage } from '@mondapac/ui/languages';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useTransition,
  type CSSProperties,
} from 'react';
import { createPortal } from 'react-dom';
import { saveLanguage } from '../account/customer-api.ts';
import { useDialog } from '../account/use-dialog.ts';
import { DEFAULT_LOCALE, languageTag } from '../i18n/locale.ts';
import { keptLanguageChoice, saveLanguageChoice } from '../i18n/language-choice.ts';
import { Icon } from '../icons/icon.tsx';
import { useStore } from './store-context.tsx';

const nativeName = (code: string) => platformLanguage(code)?.nativeName ?? code;

/**
 * The language picker of the store header (translation plan 3.2): a pill with the page's language
 * and a list of the languages an admin offers; a sheet from the bottom on a phone. A choice keeps the
 * address, the search and the cart: it is saved (a signed-in buyer's to the account, the same value
 * as Settings; a guest's in one cookie), then the page is read again in the new language. The
 * language changes only when that worked; otherwise the list says so and the old language stays.
 */
export function LanguagePicker({ languages }: { readonly languages: readonly string[] }) {
  const t = useTranslations('header');
  const ts = useTranslations('account.settings');
  const close = useTranslations('deliver')('close');
  const current = languageTag(useLocale());
  const router = useRouter();
  const { customer, sessionReady, online, languageOpen: open, setLanguageOpen } = useStore();
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  // The page is being read again in the chosen language.
  const [reading, startReading] = useTransition();
  const asked = useRef<string | null>(null);
  /** The guest's cookie before this choice, put back when the page could not follow it. */
  const before = useRef<string | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [more, setMore] = useState(false);
  const [place, setPlace] = useState<CSSProperties>({});
  const id = useId();
  const label = ts('language-label');

  const measure = useCallback(() => {
    const el = list.current;
    if (el) setMore(el.scrollHeight - el.scrollTop - el.clientHeight > 4);
  }, []);
  useDialog(
    open,
    () => setLanguageOpen(false),
    panel,
    (root) => root.querySelector<HTMLElement>('[aria-current]'),
  );

  // The panel is drawn on <body>, so nothing of the page can cover it; its place follows the button.
  // The sheet of a phone ignores the place (language-picker.css).
  useLayoutEffect(() => {
    if (!open) return;
    const put = () => {
      const box = button.current?.getBoundingClientRect();
      if (box === undefined) return;
      const rtl = getComputedStyle(button.current!).direction === 'rtl';
      const end = rtl ? box.left : document.documentElement.clientWidth - box.right;
      setPlace({
        '--lang-top': `${box.bottom + 8}px`,
        '--lang-end': `${Math.max(8, end)}px`,
      } as CSSProperties);
      measure();
    };
    put();
    window.addEventListener('scroll', put, true);
    window.addEventListener('resize', put);
    return () => {
      window.removeEventListener('scroll', put, true);
      window.removeEventListener('resize', put);
    };
  }, [open, measure]);
  // After `useDialog` moved the focus there: the current language is in sight in a long list.
  useEffect(() => {
    if (!open) return;
    const row = list.current?.querySelector<HTMLElement>('[aria-current]');
    row?.scrollIntoView?.({ block: 'nearest' });
    measure();
  }, [open, measure]);

  const fail = useCallback(() => {
    asked.current = null;
    setBusy(null);
    setFailed(true);
    // Also when the buyer closed the list while it was working: they still learn it did not change.
    setLanguageOpen(true);
  }, [setLanguageOpen]);

  // The page came in another language, also when it came late: the list has done its work.
  const shown = useRef(current);
  useEffect(() => {
    if (shown.current === current) return;
    shown.current = current;
    asked.current = null;
    setBusy(null);
    setFailed(false);
    setLanguageOpen(false);
  }, [current, setLanguageOpen]);
  // The page was read again and still has the old language (the chosen one was turned off a moment
  // ago): nothing changed, and the list says so.
  useEffect(() => {
    if (asked.current === null || reading) return;
    // Not read again yet (an old tab, or no answer): the choice is kept and shows on the next load.
    if (isRefreshHeld()) {
      setBusy(null);
      setLanguageOpen(false);
      return;
    }
    if (before.current !== null) saveLanguageChoice(before.current, DEFAULT_LOCALE);
    fail();
  }, [reading, fail, setLanguageOpen]);

  async function choose(code: string) {
    if (busy !== null) return;
    if (code === current) return setLanguageOpen(false);
    setFailed(false);
    if (!online) return fail();
    setBusy(code);
    // Before the session is read a signed-in buyer looks like a guest, so the API decides.
    const result =
      customer !== null || !sessionReady
        ? await saveLanguage(code === DEFAULT_LOCALE ? null : code)
        : null;
    const guest = result === null || result.kind === 'signed-out';
    before.current = guest ? (keptLanguageChoice() ?? DEFAULT_LOCALE) : null;
    const saved = guest ? saveLanguageChoice(code, DEFAULT_LOCALE) : result.kind === 'ok';
    if (!saved) return fail();
    startReading(() => {
      asked.current = code;
      router.refresh();
    });
  }

  return (
    <>
      <button
        ref={button}
        className="langbtn"
        type="button"
        aria-label={t('language', { language: nativeName(current) })}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setFailed(false);
          setLanguageOpen(true);
        }}
      >
        <Icon name="globe" />
        <bdi className="lname">{nativeName(current)}</bdi>
        <span className="lchev">
          <Icon name="chevd" />
        </span>
      </button>
      {open
        ? createPortal(
            <>
              <div className="langscrim" onClick={() => setLanguageOpen(false)} />
              <div
                ref={panel}
                className="langpop"
                style={place}
                role="dialog"
                aria-modal="true"
                aria-labelledby={id}
              >
                <div className="langhead">
                  <b id={id}>{label}</b>
                  <button
                    className="iconbtn"
                    type="button"
                    aria-label={close}
                    onClick={() => setLanguageOpen(false)}
                  >
                    <Icon name="close" />
                  </button>
                </div>
                {failed ? (
                  <p className="langfail" role="alert">
                    <Icon name="info" />
                    <span>{ts('language-failed')}</span>
                  </p>
                ) : null}
                <ul ref={list} data-more={more ? '' : undefined} onScroll={measure}>
                  {languages.map((code) => {
                    const language = platformLanguage(code);
                    return (
                      <li key={code}>
                        <button
                          type="button"
                          aria-current={code === current ? 'true' : undefined}
                          aria-busy={code === busy ? 'true' : undefined}
                          aria-disabled={busy !== null && code !== busy ? 'true' : undefined}
                          onFocus={(event) =>
                            event.currentTarget.scrollIntoView?.({ block: 'nearest' })
                          }
                          onClick={() => void choose(code)}
                        >
                          <bdi lang={language?.htmlLang ?? code}>{nativeName(code)}</bdi>
                          {language !== null && language.englishName !== language.nativeName ? (
                            <small lang="en" dir="ltr">
                              {language.englishName}
                            </small>
                          ) : null}
                          {code === busy ? (
                            <span className="langspin" aria-hidden="true" />
                          ) : code === current ? (
                            <Icon name="check" />
                          ) : null}
                        </button>
                      </li>
                    );
                  })}
                </ul>
                <span className="sr-only" role="status">
                  {busy === null ? '' : t('language-changing')}
                </span>
              </div>
            </>,
            document.body,
          )
        : null}
    </>
  );
}
