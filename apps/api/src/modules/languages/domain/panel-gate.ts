import type { GateProgress } from './publish-gate';

// The publish gate of a panel language (ADR-0068 decision 4). A panel is read by sellers and admins,
// not by buyers: there is no legal page, no fixed list and no lawyer in it. Pure: no I/O.

/** The checks of a panel, in the order the page lists them. */
export const PANEL_GATE_CHECKS = ['panel-texts', 'sensitive-texts', 'pages-seen'] as const;
export type PanelGateCheckId = (typeof PANEL_GATE_CHECKS)[number];

export interface PanelGateInput {
  /** The panel's active texts, and how many of them are Reviewed in the language. */
  readonly texts: GateProgress;
  /**
   * The active texts on the sensitive list of the running code, and how many of them a second person
   * approved. A text saved before its key joined the list has no approver and is not done.
   */
  readonly sensitive: GateProgress;
  /** A person ticked that they looked at the panel's pages in the language. */
  readonly pagesSeen: boolean;
}

export interface PanelGateCheck {
  readonly id: PanelGateCheckId;
  readonly done: boolean;
  /** Null for the yes-or-no check (pages seen). */
  readonly progress: GateProgress | null;
}

export interface PanelGateAnswer {
  readonly checks: readonly PanelGateCheck[];
  readonly checksLeft: number;
  readonly ready: boolean;
}

export function evaluatePanelGate(input: PanelGateInput): PanelGateAnswer {
  const checks: PanelGateCheck[] = [
    {
      id: 'panel-texts',
      // Nothing to count is not done: the texts of the panel were never synced.
      done: input.texts.total > 0 && input.texts.done === input.texts.total,
      progress: input.texts,
    },
    {
      id: 'sensitive-texts',
      done: input.texts.total > 0 && input.sensitive.done === input.sensitive.total,
      progress: input.sensitive,
    },
    { id: 'pages-seen', done: input.pagesSeen, progress: null },
  ];
  const checksLeft = checks.filter((check) => !check.done).length;
  return { checks, checksLeft, ready: checksLeft === 0 };
}
