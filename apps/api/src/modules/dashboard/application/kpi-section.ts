import { Logger } from '@nestjs/common';
import type { Result } from '@mondapac/shared-kernel';
import type { KpiFailure } from '../../reporting';

const logger = new Logger('AdminKpis');

/** One section of the KPI answer: its numbers, or `error` when it failed or took too long. */
export type KpiSection<T> =
  { readonly status: 'ok'; readonly value: T } | { readonly status: 'error' };

/** A ratio in basis points (1250 is 12.5%), rounded half up; null when the denominator is 0. */
export function rateBp(numerator: number, denominator: number): number | null {
  if (!(denominator > 0)) return null;
  return Math.round((numerator * 10_000) / denominator);
}

/** The class name of a thrown value (never its message). */
export const nameOf = (error: unknown): string => {
  const name = error instanceof Error ? error.constructor.name : typeof error;
  return /^[A-Za-z0-9_]{1,64}$/.test(name) ? name : 'unknown';
};

/**
 * Runs one read with a time limit. A read the owner refuses (`access.denied`) is left out like a
 * key the viewer does not hold; one that fails, takes too long or throws is `error`, so one slow
 * section never fails the other.
 */
export async function section<T>(
  name: string,
  timeoutMs: number,
  read: () => Promise<Result<T, KpiFailure>>,
): Promise<KpiSection<T> | null> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<'timed-out'>((resolve) => {
    timer = setTimeout(() => resolve('timed-out'), timeoutMs);
    timer.unref();
  });
  try {
    const answer = await Promise.race([read(), limit]);
    if (answer === 'timed-out') {
      logger.warn({ msg: 'dashboard.admin-kpis.section', section: name, outcome: 'timeout' });
      return { status: 'error' };
    }
    if (answer.ok) return { status: 'ok', value: answer.value };
    if (answer.error.code === 'access.denied') return null;
    logger.warn({ msg: 'dashboard.admin-kpis.section', section: name, outcome: answer.error.code });
    return { status: 'error' };
  } catch (error) {
    logger.warn({
      msg: 'dashboard.admin-kpis.section',
      section: name,
      outcome: 'threw',
      error: nameOf(error),
    });
    return { status: 'error' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * {@link section} for an owner that takes an `AbortSignal`: aborted at the time limit, so the owner
 * stops before its next read (a query already running is not cancelled).
 */
export async function sectionWithSignal<T>(
  name: string,
  timeoutMs: number,
  read: (signal: AbortSignal) => Promise<Result<T, KpiFailure>>,
): Promise<KpiSection<T> | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref();
  try {
    return await section(name, timeoutMs, () => read(controller.signal));
  } finally {
    clearTimeout(timer);
  }
}
