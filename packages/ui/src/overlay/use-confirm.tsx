'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ConfirmAction } from './confirm-action.tsx';

export interface ConfirmQuestion {
  /** Names the thing: "Remove Summer specials?". */
  readonly title: string;
  /** What happens, and whether it can be brought back. */
  readonly body: ReactNode;
  readonly confirmLabel: string;
  readonly cancelLabel: string;
  readonly onConfirm: () => void;
}

/**
 * The `ConfirmAction` dialog (level 2) for a step that runs in the page itself, such as taking a
 * slide out of a draft: `ask` opens the question, and the step runs only after Confirm. It runs when
 * the dialog is closed and has given the focus back, so a step that moves the focus (to the next
 * row) keeps it. An action that saves on the server uses `ConfirmAction` itself, which stays open
 * for the wait and shows a refusal. Rules: docs/design/delete-confirmation.md.
 */
export function useConfirm(): {
  readonly ask: (question: ConfirmQuestion) => void;
  readonly dialog: ReactNode;
} {
  const [question, setQuestion] = useState<ConfirmQuestion | null>(null);
  const agreed = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (question !== null || agreed.current === null) return;
    const run = agreed.current;
    agreed.current = null;
    // After the dialog's own focus return, which waits for the same kind of task.
    setTimeout(run, 0);
  }, [question]);
  const ask = useCallback((next: ConfirmQuestion) => setQuestion(next), []);
  return {
    ask,
    dialog:
      question === null ? null : (
        <ConfirmAction
          open
          level={2}
          title={question.title}
          body={question.body}
          rowName=""
          confirmLabel={question.confirmLabel}
          cancelLabel={question.cancelLabel}
          pending={false}
          onConfirm={() => {
            agreed.current = question.onConfirm;
            setQuestion(null);
          }}
          onCancel={() => setQuestion(null)}
        />
      ),
  };
}
