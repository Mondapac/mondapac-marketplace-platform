'use client';

import { useUnsavedChangesGuard } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { problemOf, SUMMARY, type SaveProblem } from './errors.ts';
import { expectNextHeading } from './heading-focus.tsx';
import { nextHref, type DetailStepKey } from './steps.ts';
import type { MyFile } from './types.ts';

/** One save of a step: the API keeps the parts of the application apart, the seller sees one button. */
export interface StepPart {
  readonly path: string;
  readonly body: Readonly<Record<string, unknown>>;
  /** Called with the answer as soon as this part is saved, so that another try does not send it again. */
  readonly onSaved: (body: never) => void;
  /** Whether to send it, asked when its turn comes; left out: yes. */
  readonly when?: () => boolean;
  /** Whether the file has what this part sent: asked when the answer to it was lost on the way. */
  readonly holds: (file: MyFile) => boolean;
}

/**
 * No answer, or one from between here and the API (the panel's own relay says 503 when the API's
 * answer is lost): it may have saved the part all the same.
 */
const answerLost = (status: number) => status === 0 || status >= 500;

/**
 * The save of a setup step. Its parts are sent one after the other, each over the version the one
 * before left, and the first over the version the page shows: a page that is out of date is refused.
 * A part whose values are refused does not stop the ones after it, so every problem of the step
 * shows at once; anything else does (a changed file, a limit, no session). The typed values stay.
 */
export function useStepSave({
  step,
  version,
  csrfToken,
  inputs,
  unsaved,
  next = nextHref(step),
}: {
  readonly step: DetailStepKey;
  /** The version of the file the page shows. */
  readonly version: number;
  readonly csrfToken: string;
  /** Whether the step has an input for a path of the API; a problem elsewhere is said in words. */
  readonly inputs: (path: string) => boolean;
  /** How many parts of the step hold something that is not saved: leaving the page then asks first. */
  readonly unsaved: number;
  /** Where a saved step goes on to; left out: the next step. */
  readonly next?: string;
}) {
  const t = useTranslations();
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  // The problems whose input the seller changed since: said once more only by the next save.
  const [edited, setEdited] = useState<ReadonlySet<string>>(new Set());
  const busy = useRef(false);
  const current = useRef(version);
  const lost = useRef<StepPart | null>(null);
  const callGuarded = useGuardedCall();
  const { dialog: leaveDialog } = useUnsavedChangesGuard(
    unsaved > 0,
    {
      title: t('settings.leave.title'),
      message: (info) => t('settings.leave.message', { count: info.count, page: info.page }),
      stay: t('settings.leave.stay'),
      leave: t('settings.leave.leave'),
    },
    { count: unsaved, page: t(`sellers.steps.${step}`) },
  );

  /**
   * After a save whose answer was lost: if the file is one version on and has what was sent, that
   * version is this page's own. Anything else stays as it was, and the API says that it is stale.
   * Answers the path of the part that turned out to be saved.
   */
  async function catchUp(): Promise<string | null> {
    const part = lost.current;
    if (part === null) return null;
    const file = await callApi<MyFile>('GET', 'sellers/my-file');
    if (!file.ok) return null;
    // On the same version still: the save may yet arrive, so the next try asks again.
    if (file.body.version === current.current + 1 && part.holds(file.body)) {
      current.current = file.body.version;
      lost.current = null;
      return part.path;
    }
    return null;
  }

  /**
   * Sends the parts and answers whether the step is saved whole. `blank` are the inputs the step
   * needs and has nothing in, with the text for each.
   */
  async function save(
    parts: readonly StepPart[],
    blank: Readonly<Record<string, string>>,
  ): Promise<boolean> {
    if (busy.current) return false;
    busy.current = true;
    setPending(true);
    setProblem(null);
    setEdited(new Set());
    let fields: Record<string, string> = { ...blank };
    let form: SaveProblem['form'] = null;
    let somethingSaved = false;
    let stopped = false;
    const arrived = await catchUp();
    for (const part of parts) {
      // A part that arrived unseen goes again even when its old values are typed back: the file has
      // the ones in between, not the ones the page thinks are saved.
      if (part.path !== arrived && part.when !== undefined && !part.when()) continue;
      const result = await callGuarded<{ readonly version?: number }>(
        'PUT',
        part.path,
        { ...part.body, expectedVersion: current.current },
        csrfToken,
      );
      if (isStepUpCancelled(result)) {
        stopped = true;
        break;
      }
      if (result.ok) {
        current.current = result.body.version ?? current.current;
        lost.current = null;
        somethingSaved = true;
        part.onSaved(result.body as never);
        continue;
      }
      if (result.failure.status === 401) {
        // The browser asks before typed values are left; whoever stays has a page that works.
        busy.current = false;
        setPending(false);
        window.location.assign('/session-ended');
        return false;
      }
      if (answerLost(result.failure.status)) lost.current = part;
      const found = problemOf(result.failure);
      Object.assign(fields, found.fields);
      form ??= found.form;
      if (Object.keys(found.fields).length === 0) {
        // Its message is the one to read: an empty field beside it would take the focus from it.
        fields = {};
        stopped = true;
        break;
      }
    }
    if (Object.keys(fields).some((path) => !inputs(path))) {
      form = { key: 'sellers.error.other-step' };
    }
    busy.current = false;
    setPending(false);
    const refused = form !== null || Object.keys(fields).length > 0;
    if (refused) setProblem({ form, fields });
    // What was saved is saved: the page's own data (a withdrawn submission) follows it.
    if (somethingSaved) router.refresh();
    return !refused && !stopped;
  }

  /** Opens the next page, whose heading takes the focus. */
  function goOn() {
    expectNextHeading();
    router.push(next);
  }

  /** The input of these paths has another value now: what was wrong with the old one goes away. */
  const clear = (...paths: readonly string[]) => {
    if (problem !== null && paths.some((path) => path in problem.fields)) {
      setEdited((before) => new Set([...before, ...paths]));
    }
  };

  const shown = useMemo<SaveProblem | null>(() => {
    if (problem === null) return null;
    const left = Object.entries(problem.fields).filter(([path]) => !edited.has(path));
    // "Check the details below" has nothing to point at once every one of them changed.
    const pointless = left.length === 0 && problem.form?.key === SUMMARY;
    return { form: pointless ? null : problem.form, fields: Object.fromEntries(left) };
  }, [problem, edited]);

  // What the focus hook watches, which an edit never changes: the invalid fields, or the form-level message when none is.
  const focusKeys = useMemo<Record<string, string>>(
    () =>
      problem === null
        ? {}
        : { ...problem.fields, ...(problem.form ? { '#form': problem.form.key } : {}) },
    [problem],
  );

  return { pending, problem: shown, save, clear, goOn, focusKeys, leaveDialog };
}
