import type { Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ok, type MarketContext } from '@mondapac/shared-kernel';
import type { HostedMarketContexts } from '../../../platform/languages/hosted-market-contexts';
import { acceptedValue, findDefinition } from '../domain/definitions';
import type { SettingsDependencies } from './settings-dependencies';

/** How often each server reads the settings; a change made on another server counts within this time. */
export const FOLLOWED_SETTINGS_REFRESH_MS = 15_000;

/** What is stored of a setting: undefined without a row, null for a value its definition does not allow. */
export type StoredValue = string | null | undefined;

/**
 * Keeps an answer in memory at what the admins stored: read at start-up for every hosted Market, then
 * every {@link FOLLOWED_SETTINGS_REFRESH_MS}, and at once on the server where it was changed. A read that
 * fails keeps the last answer.
 */
export abstract class FollowedSettings implements OnModuleInit, OnModuleDestroy {
  #timer: NodeJS.Timeout | null = null;
  /** The last read of each Market: the next one starts after it, so an older answer never wins. */
  readonly #last = new Map<string, Promise<void>>();

  constructor(
    private readonly deps: Pick<SettingsDependencies, 'unitOfWork' | 'settings'>,
    private readonly hosted: Pick<HostedMarketContexts, 'all'>,
    private readonly logger: Pick<Logger, 'warn'>,
    private readonly refreshMs: number = FOLLOWED_SETTINGS_REFRESH_MS,
  ) {}

  /** The setting codes the answer is made of. */
  protected abstract readonly codes: readonly string[];
  /** The log line of a read that failed. */
  protected abstract readonly keptMessage: string;
  protected abstract publish(market: MarketContext, stored: (code: string) => StoredValue): void;

  async onModuleInit(): Promise<void> {
    await this.#followAll();
    this.#timer = setInterval(() => void this.#followAll(), this.refreshMs);
    this.#timer.unref();
  }

  onModuleDestroy(): void {
    if (this.#timer !== null) clearInterval(this.#timer);
    this.#timer = null;
  }

  follow(market: MarketContext): Promise<void> {
    const read = (this.#last.get(market.marketId) ?? Promise.resolve()).then(() =>
      this.#read(market),
    );
    this.#last.set(market.marketId, read);
    return read;
  }

  /** Never rejects. */
  async #read(market: MarketContext): Promise<void> {
    try {
      const read = await this.deps.unitOfWork.run(
        market,
        async () => {
          const stored = new Map<string, StoredValue>();
          for (const code of this.codes) {
            const row = await this.deps.settings.find(market, code);
            if (row !== null) stored.set(code, acceptedValue(findDefinition(code)!, row.value));
          }
          return ok(stored);
        },
        { readOnly: true },
      );
      if (!read.ok) throw new Error('the read answered an error');
      this.publish(market, (code) => read.value.get(code));
    } catch {
      this.logger.warn({ msg: this.keptMessage, marketId: market.marketId });
    }
  }

  async #followAll(): Promise<void> {
    await Promise.all(this.hosted.all().map((market) => this.follow(market)));
  }
}
