'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { PopupSignUp } from './popup-answer.ts';
import type { CodeProblem, CodeStep } from '../account/use-email-code.ts';
import { SignUpFrame } from './sign-up-frame.tsx';

const EXAMPLE = 'name@example.com';
/** The code that shows what a wrong one looks like; any other six digits go on. */
const WRONG_CODE = '000000';

/** What ended the preview's popup, for the line that says what a buyer would get. */
export type SignUpPreviewEnd = 'closed' | 'password' | 'created';

/**
 * A sign-up form in the admin's preview: every step can be walked through as a buyer would, and
 * nothing is sent, checked or kept. Every step says so.
 */
export function SignUpPreview({
  view,
  onEnd,
}: {
  readonly view: PopupSignUp;
  readonly onEnd: (end: SignUpPreviewEnd) => void;
}) {
  const t = useTranslations('popup-preview.sign-up');
  const [step, setStep] = useState<CodeStep>('email');
  const [email, setEmail] = useState(EXAMPLE);
  const [problem, setProblem] = useState<CodeProblem | null>(null);
  const go = (next: CodeStep) => {
    setProblem(null);
    setStep(next);
  };
  return (
    <SignUpFrame
      view={view}
      step={step}
      email={email}
      problem={problem}
      resend={{ wait: 45, state: 'idle', ready: false }}
      note={t(step, { code: WRONG_CODE })}
      onClose={() => onEnd('closed')}
      onEmail={(typed) => {
        // An empty field goes on with an example, so nobody has to type an address to look.
        if (typed !== '' && !/^[^\s@]+@[^\s@]+$/u.test(typed)) {
          setProblem({ kind: 'email-invalid' });
          return;
        }
        setEmail(typed === '' ? EXAMPLE : typed);
        go('code');
      }}
      onCode={(digits) => {
        if (digits.length !== 6) setProblem({ kind: 'format' });
        else if (digits === WRONG_CODE) setProblem({ kind: 'invalid', attemptsLeft: 4 });
        else go('welcome');
      }}
      onEdit={() => setProblem(null)}
      onChangeEmail={() => go('email')}
      onResend={() => undefined}
      onUsePassword={() => onEnd('password')}
      onResetPassword={() => onEnd('password')}
      onCreate={() => onEnd('created')}
    />
  );
}
