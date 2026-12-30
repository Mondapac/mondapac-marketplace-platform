'use client';

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Icon } from '../icons/icon.tsx';
import { useStore } from '../shell/store-context.tsx';
import { AccountFrame, useInstantDay } from './account-area.tsx';
import type { ApiResult } from './customer-api.ts';
import {
  FOOD_CONSENT_VERSION,
  readMyFoodPreferences,
  removeMyFoodPreferences,
  saveMyFoodPreferences,
  type AvoidLevel,
  type FoodPreferences,
} from './food-preferences-api.ts';
import type { FoodVocabulary } from './food-vocabulary.ts';

/**
 * Food preferences (diet and allergen plan, DA5): the allergens the buyer avoids (as a preference:
 * "Contains" clashes; or as an allergy: "May contain" clashes too) and the diets they follow. Kept
 * only after the buyer ticks the consent box of the current text, and deleted in one click, which
 * withdraws the consent. The words come from the Market (`vocabulary`, read by the server page);
 * the saved choices from `customers/me/food-preferences`. In the sample store the page works but
 * keeps nothing. No AI and no health advice here: the page only records what the buyer says.
 */

type Level = AvoidLevel | 'none';
const LEVELS: readonly Level[] = ['none', 'preference', 'allergy'];

type Loaded =
  | { readonly kind: 'loading' }
  | { readonly kind: 'failed' }
  | { readonly kind: 'ok'; readonly kept: FoodPreferences };

type Note = null | 'saved' | 'sample-saved' | 'deleted' | 'failed' | 'consent-changed';

export function FoodPreferencesPage({
  vocabulary,
}: {
  /** The Market's words; null when they could not be read (only delete is offered). */
  readonly vocabulary: FoodVocabulary | null;
}) {
  const t = useTranslations('account.food');
  const title = useTranslations('account.titles')('food');
  const day = useInstantDay();
  const { live, customer } = useStore();
  const signedIn = live && customer !== null;
  const [loaded, setLoaded] = useState<Loaded>(
    signedIn
      ? { kind: 'loading' }
      : { kind: 'ok', kept: { saved: false, consentVersion: FOOD_CONSENT_VERSION } },
  );
  const [round, setRound] = useState(0);
  const [levels, setLevels] = useState<Readonly<Record<string, AvoidLevel>>>({});
  const [diets, setDiets] = useState<ReadonlySet<string>>(new Set());
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState<null | 'save' | 'delete'>(null);
  const [note, setNote] = useState<Note>(null);
  const changedId = useId();
  const noteRef = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    // Delete takes its own button away: the result note gets the focus instead.
    if (note === 'deleted') noteRef.current?.focus();
  }, [note]);

  const take = (kept: FoodPreferences) => {
    setLoaded({ kind: 'ok', kept });
    setLevels(kept.saved ? Object.fromEntries(kept.allergens.map((a) => [a.code, a.level])) : {});
    setDiets(new Set(kept.saved ? kept.diets : []));
    // Agreement already given to this text stays ticked; a new text must be ticked again.
    setAgreed(kept.saved && kept.consentVersion === FOOD_CONSENT_VERSION);
  };

  useEffect(() => {
    if (!signedIn) return;
    let current = true;
    setLoaded({ kind: 'loading' });
    void readMyFoodPreferences().then((result) => {
      if (!current) return;
      if (result.kind === 'ok') take(result.value);
      else setLoaded({ kind: 'failed' });
    });
    return () => {
      current = false;
    };
  }, [signedIn, round]);

  const chosen = useMemo(
    () => Object.entries(levels).map(([code, level]) => ({ code, level })),
    [levels],
  );
  const empty = chosen.length === 0 && diets.size === 0;

  const ended = (result: ApiResult<FoodPreferences>, done: 'saved' | 'deleted') => {
    if (result.kind === 'ok') {
      take(result.value);
      setNote(done);
    } else if (result.kind === 'invalid' && result.code === 'customers.food-consent-required') {
      setAgreed(false);
      setNote('consent-changed');
    } else {
      setNote('failed');
    }
  };

  const save = async () => {
    if (empty || !agreed || busy !== null) return;
    setNote(null);
    if (!signedIn) {
      setNote('sample-saved');
      return;
    }
    setBusy('save');
    const order = vocabularyOrder(vocabulary);
    const result = await saveMyFoodPreferences({
      allergens: [...chosen].sort((a, b) => order(a.code) - order(b.code)),
      diets: [...diets],
    });
    setBusy(null);
    ended(result, 'saved');
  };

  const remove = async () => {
    if (busy !== null) return;
    setNote(null);
    if (!signedIn) {
      take({ saved: false, consentVersion: FOOD_CONSENT_VERSION });
      setNote('deleted');
      return;
    }
    setBusy('delete');
    const result = await removeMyFoodPreferences();
    setBusy(null);
    ended(result, 'deleted');
  };

  const setLevel = (code: string, level: Level) => {
    setNote(null);
    // A chosen group covers its members: their own levels are dropped, never sent beside it.
    const members = vocabulary?.groups.find((g) => g.code === code)?.members ?? [];
    setLevels((now) => {
      const next = { ...now };
      if (level === 'none') delete next[code];
      else {
        next[code] = level;
        for (const member of members) delete next[member];
      }
      return next;
    });
  };
  const toggleDiet = (code: string) => {
    setNote(null);
    setDiets((now) => {
      const next = new Set(now);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  };

  const kept = loaded.kind === 'ok' ? loaded.kept : null;
  // Agreed to an older text: say so beside the box (a refused save says it in the note below).
  const outdated =
    kept?.saved === true &&
    kept.consentVersion !== FOOD_CONSENT_VERSION &&
    note !== 'consent-changed' &&
    !agreed;
  return (
    <AccountFrame title={title}>
      <p className="ac-note">
        <Icon name="info" />
        <span>{t('intro')}</span>
      </p>
      {signedIn ? null : (
        <p className="ac-note ac-warn">
          <Icon name="warn" />
          <span>{t('sample')}</span>
        </p>
      )}
      {loaded.kind === 'loading' ? (
        <section className="ac-card" aria-busy="true">
          <p>{t('loading')}</p>
        </section>
      ) : loaded.kind === 'failed' ? (
        <section className="ac-card" role="alert">
          <p>{t('load-failed')}</p>
          <div className="ac-acts">
            <button
              type="button"
              className="btn ghost small"
              onClick={() => setRound((n) => n + 1)}
            >
              {t('retry')}
            </button>
          </div>
        </section>
      ) : (
        <>
          {vocabulary === null ? (
            <p className="ac-note ac-warn" role="alert">
              <Icon name="warn" />
              <span>{t('words-failed')}</span>
            </p>
          ) : (
            <>
              <AllergenCard vocabulary={vocabulary} levels={levels} onLevel={setLevel} />
              <DietCard vocabulary={vocabulary} diets={diets} onToggle={toggleDiet} />
              <section className="ac-card fp-keep">
                {outdated ? (
                  <p className="ac-note ac-warn" id={changedId}>
                    <Icon name="warn" />
                    <span>{t('consent-changed')}</span>
                  </p>
                ) : null}
                <label className="ac-check">
                  <input
                    type="checkbox"
                    checked={agreed}
                    aria-describedby={outdated ? changedId : undefined}
                    onChange={(event) => {
                      setNote(null);
                      setAgreed(event.target.checked);
                    }}
                  />
                  <span>{t('consent-2')}</span>
                </label>
                {empty ? (
                  <p className="fp-hint">{t('pick-one')}</p>
                ) : !agreed ? (
                  <p className="fp-hint">{t('tick-to-save')}</p>
                ) : null}
                <div className="ac-acts">
                  <button
                    type="button"
                    className="btn"
                    disabled={empty || !agreed || busy !== null}
                    onClick={() => void save()}
                  >
                    {busy === 'save' ? t('saving') : t('save')}
                  </button>
                </div>
              </section>
            </>
          )}
          {kept?.saved === true ? (
            <section className="ac-card fp-kept">
              <p className="fp-hint">
                {t('saved-on', {
                  day: day(kept.updatedAt, kept.updatedAt.slice(0, 10)),
                  agreed: day(kept.consentedAt, kept.consentedAt.slice(0, 10)),
                })}
              </p>
              <div className="ac-acts">
                <button
                  type="button"
                  className="btn ghost"
                  disabled={busy !== null}
                  onClick={() => void remove()}
                >
                  <Icon name="trash" />
                  {busy === 'delete' ? t('deleting') : t('delete')}
                </button>
              </div>
            </section>
          ) : null}
        </>
      )}
      <div className="ac-live" role="status">
        {note === null ? null : (
          <p
            ref={noteRef}
            tabIndex={-1}
            className={
              note === 'failed' || note === 'consent-changed' ? 'ac-note ac-warn' : 'ac-note'
            }
          >
            <Icon name={note === 'failed' || note === 'consent-changed' ? 'warn' : 'check'} />
            <span>{t(note)}</span>
          </p>
        )}
      </div>
    </AccountFrame>
  );
}

/** The place of a code in the Market's list (groups first), so a save keeps the shown order. */
function vocabularyOrder(vocabulary: FoodVocabulary | null): (code: string) => number {
  const codes = [
    ...(vocabulary?.groups.map((g) => g.code) ?? []),
    ...(vocabulary?.allergens.map((a) => a.code) ?? []),
  ];
  return (code) => {
    const at = codes.indexOf(code);
    return at === -1 ? codes.length : at;
  };
}

function AllergenCard({
  vocabulary,
  levels,
  onLevel,
}: {
  readonly vocabulary: FoodVocabulary;
  readonly levels: Readonly<Record<string, AvoidLevel>>;
  readonly onLevel: (code: string, level: Level) => void;
}) {
  const t = useTranslations('account.food');
  const id = useId();
  const groupOf = (code: string) => vocabulary.groups.find((g) => g.members.includes(code));
  const rows: { code: string; name: string; group: boolean }[] = [];
  for (const allergen of vocabulary.allergens) {
    const group = groupOf(allergen.code);
    if (group !== undefined && group.members[0] === allergen.code) {
      rows.push({ code: group.code, name: groupName(t, group.code), group: true });
    }
    rows.push({ ...allergen, group: false });
  }
  return (
    <section className="ac-card" aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`}>{t('allergens')}</h2>
      <p className="fp-hint" id={`${id}-help`}>
        {t('allergens-help')}
      </p>
      <ul className="fp-list">
        {rows.map((row) => {
          const group = row.group ? undefined : groupOf(row.code);
          // A member of a chosen group is covered by it: one line under the group, not a row each.
          if (group !== undefined && levels[group.code] !== undefined) return null;
          const level: Level = levels[row.code] ?? 'none';
          const members = row.group
            ? vocabulary.groups
                .find((g) => g.code === row.code)
                ?.members.map((code) => vocabulary.allergens.find((a) => a.code === code)?.name)
                .filter((name): name is string => name !== undefined)
            : undefined;
          return (
            <li key={row.code} className={row.group ? 'fp-row fp-group' : 'fp-row'}>
              <span className="fp-name">
                {row.name}
                {members !== undefined && level !== 'none' ? (
                  <span className="fp-covered">
                    {t('group-covers', { names: members.join(', ') })}
                  </span>
                ) : null}
              </span>
              <div
                className="ac-seg fp-seg"
                role="group"
                aria-label={t('level-label', { name: row.name })}
                aria-describedby={`${id}-help`}
              >
                {LEVELS.map((choice) => (
                  <button
                    key={choice}
                    type="button"
                    aria-pressed={level === choice}
                    onClick={() => onLevel(row.code, choice)}
                  >
                    {t(`level-${choice}`)}
                  </button>
                ))}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function groupName(t: ReturnType<typeof useTranslations<'account.food'>>, code: string): string {
  return code === 'tree-nuts' ? t('group-tree-nuts') : code;
}

function computedName(t: ReturnType<typeof useTranslations<'account.food'>>, code: string) {
  if (code === 'low-sugar') return t('diet-low-sugar');
  if (code === 'low-salt') return t('diet-low-salt');
  if (code === 'low-carb') return t('diet-low-carb');
  return code;
}

function DietCard({
  vocabulary,
  diets,
  onToggle,
}: {
  readonly vocabulary: FoodVocabulary;
  readonly diets: ReadonlySet<string>;
  readonly onToggle: (code: string) => void;
}) {
  const t = useTranslations('account.food');
  const id = useId();
  const words = [
    ...vocabulary.diets,
    ...vocabulary.computedDiets.map((code) => ({ code, name: computedName(t, code) })),
  ];
  if (words.length === 0) return null;
  return (
    <section className="ac-card" aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`}>{t('diets')}</h2>
      <p className="fp-hint">{t('diets-help')}</p>
      <ul className="fp-diets">
        {words.map((diet) => (
          <li key={diet.code}>
            <label className="ac-check">
              <input
                type="checkbox"
                checked={diets.has(diet.code)}
                onChange={() => onToggle(diet.code)}
              />
              <span>{diet.name}</span>
            </label>
          </li>
        ))}
      </ul>
    </section>
  );
}
