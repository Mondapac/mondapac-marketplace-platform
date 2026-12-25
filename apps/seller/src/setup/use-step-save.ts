'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState } from 'react';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { problemOf, type SaveProblem } from './errors.ts';
import { expectNextHeading } from './heading-focus.tsx';
import { nextHref, type DetailStepKey } from './steps.ts';

/** One save of a step: the API keeps the parts of the application apart, the seller sees one button. */
export interface StepPart {
  readonly path: string;
  readonly body: Readonly<Record<string, unknown>>;
  /** Called with the answer as soon as this part is saved, so that another try does not send it again. */
  readonly onSaved: (body: never) => void;
  /** Whether to send it, asked when its turn comes; left out: yes. */
  readonly when?: (somethingSaved: boolean) => boolean;
}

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
}: {
  readonly step: DetailStepKey;
  /** The version of the file the page shows. */
  readonly version: number;
  readonly csrfToken: string;
  /** Whether the step has an input for a path of the API; a problem elsewhere is said in words. */
  readonly inputs: (path: string) => boolean;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  // The problems whose input the seller changed since: said once more only by the next save.
  const [edited, setEdited] = useState<ReadonlySet<string>>(new Set());
  const busy = useRef(false);
  const current = useRef(version);
  const callGuarded = useGuardedCall();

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
    const fields: Record<string, string> = { ...blank };
    let form: SaveProblem['form'] = null;
    let somethingSaved = false;
    let stopped = false;
    for (const part of parts) {
      if (part.when !== undefined && !part.when(somethingSaved)) continue;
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
        somethingSaved = true;
        part.onSaved(result.body as never);
        continue;
      }
      if (result.failure.status === 401) {
        window.location.assign('/session-ended');
        return false;
      }
      const found = problemOf(result.failure);
      Object.assign(fields, found.fields);
      form ??= found.form;
      if (Object.keys(found.fields).length === 0) {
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

  /** Opens the next step, whose heading takes the focus. */
  function goOn() {
    expectNextHeading();
    router.push(nextHref(step));
  }

  /** The input of these paths has another value now: what was wrong with the old one goes away. */
  const clear = (...paths: readonly string[]) => {
    if (problem !== null && paths.some((path) => path in problem.fields)) {
      setEdited((before) => new Set([...before, ...paths]));
    }
  };

  const shown = useMemo<SaveProblem | null>(
    () =>
      problem === null
        ? null
        : {
            form: problem.form,
            fields: Object.fromEntries(
              Object.entries(problem.fields).filter(([path]) => !edited.has(path)),
            ),
          },
    [problem, edited],
  );

  // What the focus hook watches, which an edit never changes: the invalid fields, or the form-level message when none is.
  const focusKeys = useMemo<Record<string, string>>(
    () =>
      problem === null
        ? {}
        : { ...problem.fields, ...(problem.form ? { '#form': problem.form.key } : {}) },
    [problem],
  );

  return { pending, problem: shown, save, clear, goOn, focusKeys };
}
