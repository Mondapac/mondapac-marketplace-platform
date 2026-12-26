import type { ReactNode } from 'react';
import { SetupTopbar } from './setup-topbar.tsx';
import { StepList, StepProgress } from './step-list.tsx';
import { isSubmittable, stepViews } from './step-states.ts';
import type { SetupStepKey } from './steps.ts';
import type { MyFile } from './types.ts';

/** The full page of a setup step: its bar, the list of steps and the step. */
export function SetupLayout({
  steps,
  back = true,
  actions,
  children,
}: {
  /** The list of steps; left out where there is nothing to go through. */
  readonly steps?: { readonly file: MyFile; readonly current: SetupStepKey } | undefined;
  /** The way to the account page; false on the page that waits for the account itself. */
  readonly back?: boolean;
  /** The help and the account menu. */
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}) {
  const listed = steps !== undefined;
  return (
    <div className="flex min-h-screen flex-col bg-page">
      <SetupTopbar back={back} actions={actions} />
      {listed ? <StepProgress current={steps.current} /> : null}
      <div
        className={`grid flex-1 grid-cols-1 ${listed ? 'md:grid-rows-[auto_1fr] min-[75rem]:grid-cols-[17rem_minmax(0,1fr)] min-[75rem]:grid-rows-1' : ''}`}
      >
        {listed ? (
          <StepList
            steps={stepViews(steps.file)}
            current={steps.current}
            closed={!isSubmittable(steps.file)}
            sent={steps.file.status === 'awaiting-review'}
          />
        ) : null}
        <main className="flex min-w-0 flex-col">{children}</main>
      </div>
    </div>
  );
}
