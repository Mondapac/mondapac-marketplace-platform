'use client';

import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useState } from 'react';
import { Icon } from '../icons/icon.tsx';
import { PalettePicker } from '../preferences/palette-picker.tsx';
import type { Palette, TextSize } from '../preferences/preferences.ts';
import { TextSizeToggle } from '../preferences/text-size-toggle.tsx';
import { useStore } from '../shell/store-context.tsx';
import { useSupportEmail } from '../shell/support-email.tsx';
import { AccountFrame } from './account-area.tsx';
import {
  useAccount,
  type PasswordLinkOutcome,
  type PasswordOutcome,
  type Profile,
} from './account-state.tsx';
import { DeletionEntry, useDeletion } from './account-deletion.tsx';
import {
  EMAIL_KINDS,
  readEmailChoices,
  saveEmailChoice,
  saveLanguage,
  type EmailChoices,
} from './customer-api.ts';
import { AcField, PasswordField } from './fields.tsx';
import { usePasswordRules } from './password-rules.ts';
import { readOwnInvitation, readStoreName } from './follow-api.ts';
import { htmlLang, languageTag } from '../i18n/locale.ts';
import { PhoneNotificationsCard, usePhoneNotifications } from '../push/phone-notifications.tsx';
import { SettingToggle } from './setting-toggle.tsx';
import { languageLabel, siteLanguage } from '../i18n/supported-languages.ts';

/**
 * Settings: Profile, Password (always open), Appearance (saved to the account, john 19 Oct; the
 * browser keeps a copy for first paint), Emails, Notifications on this device (while the Market has
 * them on) and Privacy. Delete account is in Privacy, and only
 * while the Market has switched it on (Off by default; otherwise a line pointing to support). A copy
 * of the buyer's data is asked for by email too: there is no self-service export yet.
 * Live: the name, password and look go to the API; the email is read-only and the mobile field is
 * hidden (no backend yet). Sample: saving changes this tab's state only.
 */
export function AccountSettings({
  palette,
  textSize,
  languages = [],
  language = null,
  foodPreferences = false,
}: {
  readonly palette: Palette;
  readonly textSize: TextSize;
  /** The languages the Market has published, the default first; the Language card shows when there is more than one. */
  readonly languages?: readonly string[];
  /** The language kept on the account, or null; one no longer published shows a one-time notice. */
  readonly language?: string | null;
  /** The Market shows buyers the Food preferences page (admin Food data switch); off hides its link. */
  readonly foodPreferences?: boolean;
}) {
  const title = useTranslations('account.titles')('settings');
  const phone = usePhoneNotifications(useAccount().source.live);
  return (
    <AccountFrame title={title}>
      <ProfileCard />
      {languages.length > 1 || (language !== null && !languages.includes(language)) ? (
        <LanguageCard languages={languages} current={language} />
      ) : null}
      <PasswordCard />
      <AppearanceCard palette={palette} textSize={textSize} />
      <EmailsCard only={phone === null} />
      {phone === null ? null : <PhoneNotificationsCard phone={phone} />}
      <PrivacyCard foodPreferences={foodPreferences} />
    </AccountFrame>
  );
}

function AppearanceCard({
  palette,
  textSize,
}: {
  readonly palette: Palette;
  readonly textSize: TextSize;
}) {
  const t = useTranslations('account.settings');
  const { saveAppearance } = useAccount();
  const [saved, setSaved] = useState(false);
  // Both values go to the API on each choice, so the other one is kept.
  const [look, setLook] = useState({ palette, textSize });
  // Cleared first, so a second choice is read out again.
  const announce = () => {
    setSaved(false);
    requestAnimationFrame(() => setSaved(true));
  };
  return (
    <section className="ac-card ac-look" aria-labelledby="settings-look">
      <h2 id="settings-look">{t('appearance')}</h2>
      <PalettePicker
        initial={palette}
        onChoose={(choice) => {
          setLook({ ...look, palette: choice });
          saveAppearance({ ...look, palette: choice });
          announce();
        }}
      />
      <TextSizeToggle
        initial={textSize}
        onChoose={(choice) => {
          setLook({ ...look, textSize: choice });
          saveAppearance({ ...look, textSize: choice });
          announce();
        }}
      />
      <p className="ac-note">
        <Icon name="info" />
        <span>{t('appearance-note')}</span>
      </p>
      <span className="sr-only" role="status">
        {saved ? t('appearance-saved') : ''}
      </span>
    </section>
  );
}

/**
 * Language: the choice kept on the account, always with every published language (the store
 * header's picker, when an admin switched it on, saves the same value). A buyer whose account has no
 * choice yet may have picked one in this browser before signing in: the select then starts at the
 * page's language, and Save keeps it. Shown only when the Market has published another language. The choice is
 * saved with a button, never on change (changing a select is not a request to change context);
 * the page reloads in the language only after the save worked, and a refused save leaves the
 * saved language in the select. A kept language the Market turned off shows a one-time notice
 * (design 7: in English, with one line in the former language, role="status"); closing it saves
 * English to the account, so it is not shown again. The select then offers what is published.
 */
function LanguageCard({
  languages,
  current,
}: {
  readonly languages: readonly string[];
  readonly current: string | null;
}) {
  const t = useTranslations('account.settings');
  const router = useRouter();
  const { source } = useAccount();
  const page = languageTag(useLocale());
  const picked = current === null && page !== 'en' && languages.includes(page);
  const kept = picked ? page : current !== null && languages.includes(current) ? current : 'en';
  const withdrawn = current !== null && !languages.includes(current) ? current : null;
  const [notice, setNotice] = useState<'shown' | 'closing' | 'failed' | 'closed'>(
    withdrawn === null ? 'closed' : 'shown',
  );
  const [saved, setSaved] = useState(kept);
  const [value, setValue] = useState(kept);
  /** The page's language is this browser's choice only: it can be saved as it stands. */
  const [unsaved, setUnsaved] = useState(picked);
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  const same = value === saved && !unsaved;
  // The language can also change in the store header while this page is open. Compared while
  // rendering, not in an effect: an effect also runs after the first paint and would undo a choice
  // made right after it.
  const [shown, setShown] = useState({ kept, picked });
  if (shown.kept !== kept || shown.picked !== picked) {
    setShown({ kept, picked });
    setSaved(kept);
    setValue(kept);
    setUnsaved(picked);
  }
  const id = useId();
  return (
    <section className="ac-card" aria-labelledby="settings-language">
      <h2 id="settings-language">{t('language')}</h2>
      {withdrawn !== null && notice !== 'closed' ? (
        <WithdrawnNotice
          code={withdrawn}
          failed={notice === 'failed'}
          closing={notice === 'closing'}
          onClose={() => {
            if (!source.live) return setNotice('closed');
            setNotice('closing');
            void saveLanguage(null).then((result) =>
              setNotice(result.kind === 'ok' ? 'closed' : 'failed'),
            );
          }}
        />
      ) : null}
      {languages.length > 1 ? (
        <form
          method="post"
          className="ac-f"
          onSubmit={(event) => {
            event.preventDefault();
            if (same || state === 'saving') return;
            if (!source.live) {
              setSaved(value);
              return setState('saved');
            }
            setState('saving');
            void saveLanguage(value === 'en' ? null : value).then((result) => {
              if (result.kind !== 'ok') {
                setValue(saved);
                return setState('failed');
              }
              setSaved(value);
              setUnsaved(false);
              setState('saved');
              router.refresh();
            });
          }}
        >
          <div className="ac-fld">
            <label htmlFor={id}>{t('language-label')}</label>
            <select
              id={id}
              value={value}
              aria-describedby={`${id}-hint`}
              onChange={(event) => {
                setValue(event.target.value);
                setState('idle');
              }}
            >
              {languages.map((code) => (
                <option key={code} value={code} lang={htmlLang(code)}>
                  {languageLabel(code)}
                </option>
              ))}
            </select>
            <small id={`${id}-hint`}>{t('language-hint')}</small>
          </div>
          {state === 'failed' ? (
            <p className="ac-note ac-warn" role="alert">
              <Icon name="info" />
              <span>{t('language-failed')}</span>
            </p>
          ) : null}
          <div className="ac-acts ac-mid">
            <button className="btn" type="submit" disabled={state === 'saving' || same}>
              {t('language-save')}
            </button>
            <span className="ac-live" role="status">
              {state === 'saved' ? (
                <span className="ac-badge ok">
                  <Icon name="check" />
                  {t('language-saved')}
                </span>
              ) : null}
            </span>
          </div>
        </form>
      ) : null}
    </section>
  );
}

/** The one-time notice of a turned-off language: English, then one line in the former language. */
function WithdrawnNotice({
  code,
  failed,
  closing,
  onClose,
}: {
  readonly code: string;
  readonly failed: boolean;
  readonly closing: boolean;
  readonly onClose: () => void;
}) {
  const t = useTranslations('account.settings');
  const entry = siteLanguage(code);
  return (
    <div className="ac-note ac-warn ac-dismiss" role="status">
      <Icon name="info" />
      <span>
        {t('language-withdrawn', { language: entry?.englishName ?? code })}
        {entry?.withdrawn ? (
          <span className="ac-block" lang={htmlLang(code)} dir={entry.direction}>
            {entry.withdrawn}
          </span>
        ) : null}
        {failed ? <span className="ac-block">{t('language-withdrawn-failed')}</span> : null}
      </span>
      <button
        className="iconbtn"
        type="button"
        aria-label={t('language-withdrawn-close')}
        disabled={closing}
        onClick={onClose}
      >
        <Icon name="close" />
      </button>
    </div>
  );
}

function ProfileCard() {
  const t = useTranslations('account.settings');
  const { profile, saveProfile, source } = useAccount();
  const live = source.live;
  const [draft, setDraft] = useState<Profile>(profile);
  const [saved, setSaved] = useState(false);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const set = (key: keyof Profile) => (text: string) => {
    setSaved(false);
    setProblem(undefined);
    setDraft({ ...draft, [key]: text });
  };
  return (
    <section className="ac-card" aria-labelledby="settings-profile">
      <h2 id="settings-profile">{t('profile')}</h2>
      <form
        method="post"
        className="ac-f"
        onSubmit={(event) => {
          event.preventDefault();
          void saveProfile({
            fullName: draft.fullName.trim() || profile.fullName,
            email: draft.email.trim() || profile.email,
            mobile: draft.mobile.trim(),
          }).then((result) => {
            if (result.ok) return setSaved(true);
            const code = result.fields.find((f) => f.path === 'displayName')?.code;
            setProblem(
              code === 'length' || code === 'characters' || code === 'blocked-term'
                ? t(`name-${code}`)
                : t('save-failed'),
            );
          });
        }}
      >
        <AcField
          label={t('full-name')}
          autoComplete="name"
          value={draft.fullName}
          onText={set('fullName')}
          hint={t('name-hint')}
          error={problem}
          required
        />
        <AcField
          label={t('email')}
          type="email"
          autoComplete="email"
          value={live ? profile.email : draft.email}
          onText={set('email')}
          hint={live ? t('email-later') : t('email-hint')}
          readOnly={live}
          required
        />
        {live ? null : (
          <AcField
            label={t('mobile')}
            autoComplete="tel"
            inputMode="tel"
            value={draft.mobile}
            onText={set('mobile')}
          />
        )}
        <div className="ac-acts ac-mid">
          <button className="btn" type="submit">
            {t('save')}
          </button>
          <span className="ac-live" role="status">
            {saved ? (
              <span className="ac-badge ok">
                <Icon name="check" />
                {t('saved')}
              </span>
            ) : null}
          </span>
        </div>
      </form>
    </section>
  );
}

/**
 * "Email me a link to set a password": the account's own address gets the reset link (it proves
 * the mailbox, as the emailed sign-in code does), whose page sets the password; then the buyer
 * signs in again with it. Shown alone for a buyer without a password, and under the change form
 * for one who forgot it.
 */
function PasswordLink({
  lead,
  secondary = false,
}: {
  readonly lead: string;
  /** Under the change form: a quieter button, so "Update password" stays the main action. */
  readonly secondary?: boolean;
}) {
  const t = useTranslations('account.settings');
  const { sendPasswordLink, profile } = useAccount();
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<PasswordLinkOutcome | null>(null);
  return (
    <div className="ac-f">
      <p>{lead}</p>
      <div className="ac-live" role="status">
        {outcome === 'sent' ? (
          <p className="ac-note">
            <Icon name="check" />
            <span>{t('link-sent', { email: profile.email })}</span>
          </p>
        ) : null}
      </div>
      {outcome === 'throttled' || outcome === 'failed' ? (
        <p className="ac-note ac-warn" role="alert">
          <Icon name="info" />
          <span>{t(`link-${outcome}`)}</span>
        </p>
      ) : null}
      <div className="ac-acts">
        <button
          className={secondary ? 'btn ghost' : 'btn'}
          type="button"
          disabled={pending}
          onClick={() => {
            setPending(true);
            setOutcome(null);
            void sendPasswordLink().then((result) => {
              setPending(false);
              setOutcome(result);
            });
          }}
        >
          {outcome === 'sent' ? t('link-again') : t('link-send')}
        </button>
      </div>
    </div>
  );
}

function PasswordCard() {
  const t = useTranslations('account.settings');
  const { source } = useAccount();
  // A buyer who signed up with an emailed code or Google has no password to type as the current
  // one: the card offers to set one through the emailed link instead.
  if (source.live && source.passwordSet === false) {
    return (
      <section className="ac-card" aria-labelledby="settings-password">
        <h2 id="settings-password">{t('password')}</h2>
        <PasswordLink lead={t('set-intro')} />
      </section>
    );
  }
  return <ChangePasswordCard />;
}

function ChangePasswordCard() {
  const t = useTranslations('account.settings');
  const { changePassword, source } = useAccount();
  // The request Market's rule (live, from the API; null until it answers, and the API decides).
  const rules = usePasswordRules(source.live);
  const min = rules?.minLength ?? 0;
  // What the API refused (live): shown beside the field it is about, or as a note.
  const [refused, setRefused] = useState<Exclude<PasswordOutcome, 'ok'> | null>(null);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [tried, setTried] = useState(false);
  const [done, setDone] = useState(false);
  const errors = {
    current:
      current === ''
        ? t('current-missing')
        : refused === 'current-incorrect'
          ? t('current-incorrect')
          : undefined,
    next:
      next === ''
        ? t('new-missing')
        : Array.from(next.normalize('NFKC')).length < min
          ? t('too-short', { min })
          : refused === 'rejected'
            ? t('rejected')
            : undefined,
    again: again !== next ? t('mismatch') : undefined,
  };
  const edit = (setter: (text: string) => void) => (text: string) => {
    setDone(false);
    setRefused(null);
    setter(text);
  };
  return (
    <section className="ac-card" aria-labelledby="settings-password">
      <h2 id="settings-password">{t('password')}</h2>
      <form
        method="post"
        className="ac-f"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          setTried(true);
          if (errors.current ?? errors.next ?? errors.again) return;
          void changePassword(current, next).then((outcome) => {
            if (outcome !== 'ok') return setRefused(outcome);
            setCurrent('');
            setNext('');
            setAgain('');
            setTried(false);
            setDone(true);
          });
        }}
      >
        <PasswordField
          label={t('current')}
          autoComplete="current-password"
          value={current}
          onText={edit(setCurrent)}
          error={tried ? errors.current : undefined}
        />
        <PasswordField
          label={t('new')}
          autoComplete="new-password"
          value={next}
          onText={edit(setNext)}
          hint={rules ? t('new-hint', { min: rules.minLength, max: rules.maxLength }) : undefined}
          error={tried ? errors.next : undefined}
        />
        <PasswordField
          label={t('confirm')}
          autoComplete="new-password"
          value={again}
          onText={edit(setAgain)}
          error={tried ? errors.again : undefined}
        />
        <div className="ac-live" role="status">
          {done ? (
            <p className="ac-note">
              <Icon name="check" />
              <span>{t('updated')}</span>
            </p>
          ) : null}
        </div>
        {refused === 'throttled' || refused === 'failed' || refused === 'invalid' ? (
          <p className="ac-note ac-warn" role="alert">
            <Icon name="info" />
            <span>{t(`password-${refused}`)}</span>
          </p>
        ) : null}
        <div className="ac-acts">
          <button className="btn" type="submit">
            {t('update')}
          </button>
        </div>
      </form>
      <PasswordLink lead={t('forgot-intro')} secondary />
    </section>
  );
}

type ConsentState = 'loading' | 'ready' | 'saving' | 'saved' | 'load-failed' | 'save-failed';

const NO_EMAIL: EmailChoices = { marketing: false, kinds: null };

/**
 * Emails: order updates (always sent) and marketing email: one switch, or a switch per kind where
 * the Market offers it (the API's answer says so). Live, a switch shows the kept consent and saves
 * on change; a save that failed puts it back and says so. Until the consent is read there is no
 * switch, so it never shows a state the account may not have.
 */
function EmailsCard({
  only,
}: {
  /** Email is the only way we write: false while the buyer can get notifications too. */
  readonly only: boolean;
}) {
  const t = useTranslations('account.settings');
  const { setCustomer } = useStore();
  const { live } = useAccount().source;
  const [choices, setChoices] = useState<EmailChoices>(NO_EMAIL);
  const [state, setState] = useState<ConsentState>(live ? 'loading' : 'ready');
  useEffect(() => {
    if (!live) return;
    let current = true;
    void readEmailChoices().then((read) => {
      if (!current) return;
      if (read.kind === 'signed-out') return setCustomer(null);
      if (read.kind !== 'ok') return setState('load-failed');
      setChoices(read.value);
      setState('ready');
    });
    return () => {
      current = false;
    };
  }, [live, setCustomer]);
  /** Shows `next` at once and saves `change`; the answer, or the choices before, then stand. */
  const save = (next: EmailChoices, change: Parameters<typeof saveEmailChoice>[0]) => {
    // One save at a time: the switch keeps focus, a second press waits for the answer.
    if (state === 'saving') return;
    const before = choices;
    setChoices(next);
    if (!live) return;
    setState('saving');
    void saveEmailChoice(change).then((result) => {
      if (result.kind === 'ok') {
        setChoices(result.value);
        return setState('saved');
      }
      setChoices(before);
      setState('save-failed');
      if (result.kind === 'signed-out') setCustomer(null);
    });
  };
  const { kinds } = choices;
  return (
    <section className="ac-card" aria-labelledby="settings-emails">
      <h2 id="settings-emails">{t('emails')}</h2>
      <div>
        <SettingToggle title={t('email-order')} body={t('email-order-body')} on locked />
        {state === 'loading' || state === 'load-failed' ? null : kinds === null ? (
          <SettingToggle
            title={t('email-offers')}
            body={t('email-marketing-body')}
            on={choices.marketing}
            onChange={(marketing) => save({ marketing, kinds }, { marketing })}
          />
        ) : (
          EMAIL_KINDS.map((kind) => (
            <SettingToggle
              key={kind}
              title={t(`email-kinds.${kind}`)}
              body={t(`email-kinds.${kind}-body`)}
              on={kinds[kind]}
              onChange={(on) => {
                const next = { ...kinds, [kind]: on };
                save({ marketing: Object.values(next).includes(true), kinds: next }, { kind, on });
              }}
            />
          ))
        )}
      </div>
      {kinds === null ? null : (
        <div className="ac-acts">
          <button
            type="button"
            className="btn ghost"
            // Not `disabled`: the button keeps the focus after it turned everything off.
            aria-disabled={!choices.marketing}
            onClick={() => {
              if (!choices.marketing) return;
              save(
                {
                  marketing: false,
                  kinds: {
                    offers: false,
                    news: false,
                    'cart-reminders': false,
                    'review-requests': false,
                  },
                },
                { marketing: false },
              );
            }}
          >
            {t('email-kinds.none')}
          </button>
        </div>
      )}
      <div className="ac-live" role="status">
        {state === 'saved' ? (
          <p className="ac-note">
            <Icon name="check" />
            <span>{t('saved')}</span>
          </p>
        ) : state === 'load-failed' ? (
          <p className="ac-note">
            <Icon name="info" />
            <span>{t('emails-load-failed')}</span>
          </p>
        ) : null}
      </div>
      {state === 'save-failed' ? (
        <p className="ac-note ac-warn" role="alert">
          <Icon name="info" />
          <span>{t('save-failed')}</span>
        </p>
      ) : null}
      {only ? <small className="ac-sub">{t('email-only')}</small> : null}
    </section>
  );
}

function PrivacyCard({ foodPreferences }: { readonly foodPreferences: boolean }) {
  const t = useTranslations('account.settings');
  const { source } = useAccount();
  const deletion = useDeletion(source.live);
  const supportEmail = useSupportEmail();
  return (
    <section className="ac-card" aria-labelledby="settings-privacy">
      <h2 id="settings-privacy">{t('privacy')}</h2>
      <div className="ac-acts">
        <Link className="btn ghost" href="/cookies">
          {t('cookies')}
        </Link>
        {foodPreferences ? (
          <Link className="btn ghost" href="/account/food-preferences">
            {t('food')}
          </Link>
        ) : null}
      </div>
      <p className="ac-sub">
        {t('data-copy-hint')} <a href={`mailto:${supportEmail}`}>{supportEmail}</a>
      </p>
      <JoinedThroughLine live={source.live} />
      <DeletionEntry deletion={deletion} />
    </section>
  );
}

/**
 * "You joined through {store}": the store whose invite link the buyer used, and what it sees. Only
 * with a store; a refused or failed read shows nothing.
 */
function JoinedThroughLine({ live }: { readonly live: boolean }) {
  const t = useTranslations('account.settings');
  const [joined, setJoined] = useState<{ slug: string | null; name: string | null } | null>(null);
  useEffect(() => {
    if (!live) return;
    let current = true;
    void readOwnInvitation().then(async (read) => {
      if (!current || read.kind !== 'ok' || read.value === null) return;
      const { slug } = read.value;
      const named = slug === null ? null : await readStoreName(slug);
      if (current) setJoined({ slug, name: named?.kind === 'ok' ? named.value.name : null });
    });
    return () => {
      current = false;
    };
  }, [live]);
  if (joined === null) return null;
  const store = joined.name ?? t('joined-store-fallback');
  return (
    <p className="ac-note" id="settings-joined">
      <Icon name="store" />
      <span>
        {t.rich('joined-through', {
          name: store,
          store: (chunks) =>
            joined.slug === null ? chunks : <Link href={`/s/${joined.slug}`}>{chunks}</Link>,
        })}
      </span>
    </p>
  );
}
