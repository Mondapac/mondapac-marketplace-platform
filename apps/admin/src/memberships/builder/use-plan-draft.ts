'use client';

import { useMemo, useState } from 'react';
import { useBuilderCalls } from './builder-calls.ts';
import { contentOf, dirtyTabs, formOf, type DraftForm, type Issues } from './draft-form.ts';
import { shownContent, type BuilderPlan, type Library, type PlanContent } from './types.ts';

const EMPTY: PlanContent = {
  presentation: { names: {}, descriptions: {}, tone: 'neutral', visibility: 'public' },
  audience: { mode: 'all', items: [] },
  entryConditions: { mode: 'all', items: [] },
  stayConditions: { mode: 'all', items: [] },
  benefits: [],
  lifeCycle: { lengthDays: null, graceDays: 0, reminderDays: [] },
  offers: [],
};

const NO_ISSUES: Issues = new Map();

/**
 * The draft of one plan while it is edited, on its own page or in a drawer of the program page: the
 * form, what is wrong with it (shown from the first Save on), and the save of the whole draft at
 * the version seen. A stale save changes nothing and keeps what was typed until `reload`.
 */
export function usePlanDraft(
  initial: BuilderPlan,
  library: Library,
  csrfToken: string,
  onSaved?: (plan: BuilderPlan) => void,
  /** A first change the caller makes for the admin (a pass that is being added). */
  begin: (form: DraftForm) => DraftForm = (form) => form,
) {
  const calls = useBuilderCalls(csrfToken);
  const [plan, setPlan] = useState(initial);
  const [saved, setSaved] = useState<DraftForm>(() =>
    formOf(shownContent(initial) ?? EMPTY, library),
  );
  const [form, setForm] = useState<DraftForm>(() => begin(saved));
  const [tried, setTried] = useState(false);
  const [refused, setRefused] = useState<Issues>(NO_ISSUES);
  const [problem, setProblem] = useState<string | null>(null);

  const checked = useMemo(() => contentOf(form, library), [form, library]);
  const changed = useMemo(() => dirtyTabs(form, saved), [form, saved]);
  const issues: Issues = tried ? new Map([...refused, ...checked.issues]) : NO_ISSUES;

  function adopt(next: BuilderPlan) {
    const fresh = formOf(shownContent(next) ?? EMPTY, library);
    setPlan(next);
    setSaved(fresh);
    setForm(fresh);
    setTried(false);
    setRefused(NO_ISSUES);
    setProblem(null);
  }

  return {
    plan,
    form,
    issues,
    problem,
    changed,
    dirty: changed.length > 0,
    pending: calls.pending,
    content: checked.content,
    set: (patch: Partial<DraftForm>) => {
      setForm((current) => ({ ...current, ...patch }));
      // The server named places by position; after an edit they may point elsewhere.
      setRefused(NO_ISSUES);
    },
    discard: () => {
      setForm(saved);
      setTried(false);
      setRefused(NO_ISSUES);
      setProblem(null);
    },
    /** Saves; answers the places that stopped it, or how it ended as a whole. */
    save: async (): Promise<Issues | 'saved' | 'refused'> => {
      setTried(true);
      setProblem(null);
      if (checked.issues.size > 0) return checked.issues;
      const outcome = await calls.saveDraft(plan.id, {
        version: plan.draft?.version ?? 0,
        content: checked.content,
      });
      if (outcome.kind === 'none') return 'refused';
      if (outcome.kind === 'ok') {
        adopt(outcome.body);
        onSaved?.(outcome.body);
        return 'saved';
      }
      setProblem(outcome.problem === 'stale' ? 'draft-stale' : outcome.problem);
      const places = new Map(outcome.fields.map(({ path, code }) => [path, code]));
      setRefused(places);
      return places.size > 0 ? places : 'refused';
    },
    /** Reads the plan again and drops what was typed. */
    reload: async () => {
      const outcome = await calls.readProgram(plan.programId);
      if (outcome.kind === 'none') return;
      const next =
        outcome.kind === 'ok' ? outcome.body.plans.find((each) => each.id === plan.id) : undefined;
      if (next !== undefined) {
        adopt(next);
        onSaved?.(next);
      } else setProblem(outcome.kind === 'refused' ? outcome.problem : 'not-found');
    },
  };
}

export type PlanDraft = ReturnType<typeof usePlanDraft>;
