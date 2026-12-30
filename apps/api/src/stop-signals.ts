/**
 * SIGTERM and SIGINT for the roles without HTTP (platform persistence design, "P", 8).
 *
 * `main.ts` imports this file before everything else, on purpose: loading the module graph and
 * building it takes seconds, and a signal that arrives meanwhile (a release replaced at once, a
 * rolled back deployment) must still end in a clean stop. Without a listener Node.js dies with 143,
 * and as process 1 of a container it does not get the signal at all, starts, and is killed later in
 * the middle of its work.
 *
 * Until {@link stopWith} is called, no relay, job or photo run has started, so there is nothing to
 * wait for: the process exits 0. Loading the files blocks the event loop, so a signal that arrives
 * then is handled a few seconds later, when the loop turns again, and still before the role starts.
 */
const STOP_SIGNALS = ['SIGTERM', 'SIGINT'] as const;

let stop: (() => Promise<void>) | undefined;

function onSignal(signal: NodeJS.Signals): void {
  if (stop === undefined) {
    // The logger is part of the graph, which does not exist yet.
    console.log(`Stopped by ${signal} before it had started`);
    process.exit(0);
    return;
  }
  stop().then(
    () => process.exit(0),
    () => process.exit(1),
  );
}

for (const signal of STOP_SIGNALS) process.once(signal, onSignal);

/**
 * From now on a signal runs `stopRole`: exit 0 after a clean stop, 1 if it fails. Call it in the
 * same turn as the role's start resolves, so no signal can fall between the two.
 */
export function stopWith(stopRole: () => Promise<void>): void {
  stop = stopRole;
}

/**
 * Takes the listeners away again: the `api` role leaves its signals to Nest (`configureApp`). First
 * it lets the event loop turn once, so a signal that came while the files were loading still ends
 * the process instead of being lost with the listeners.
 */
export async function releaseStopSignals(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
  for (const signal of STOP_SIGNALS) process.off(signal, onSignal);
}
