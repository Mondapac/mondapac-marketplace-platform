import type { Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ok, type MarketContext } from '@mondapac/shared-kernel';
import type { HostedMarketContexts } from '../../../platform/languages/hosted-market-contexts';
import type { LiveBusinessRegisterSwitch } from '../../../platform/market-config/business-register-switch';
import { acceptedValue, findDefinition, SELLER_REGISTER_LOOKUP_CODE } from '../domain/definitions';
import type { SettingsDependencies } from './settings-dependencies';

/** How often each server reads the switch; a change made on another server counts within this time. */
export const REGISTER_SWITCH_REFRESH_MS = 15_000;

/**
 * Keeps {@link LiveBusinessRegisterSwitch} at what the admins stored: read at start-up for every
 * hosted Market, then every {@link REGISTER_SWITCH_REFRESH_MS}, and at once on the server where it was
 * changed. A read that fails keeps the last answer; a stored value the definition does not allow is off.
 */
export class FollowedBusinessRegisterSwitch implements OnModuleInit, OnModuleDestroy {
  #timer: NodeJS.Timeout | null = null;
  /** The last read of each Market: the next one starts after it, so an older answer never wins. */
  readonly #last = new Map<string, Promise<void>>();

  constructor(
    private readonly deps: Pick<SettingsDependencies, 'unitOfWork' | 'settings'>,
    private readonly live: LiveBusinessRegisterSwitch,
    private readonly hosted: Pick<HostedMarketContexts, 'all'>,
    private readonly logger: Pick<Logger, 'warn'>,
    private readonly refreshMs: number = REGISTER_SWITCH_REFRESH_MS,
  ) {}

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
        async () => ok(await this.deps.settings.find(market, SELLER_REGISTER_LOOKUP_CODE)),
        { readOnly: true },
      );
      if (!read.ok) throw new Error('the read answered an error');
      const definition = findDefinition(SELLER_REGISTER_LOOKUP_CODE)!;
      this.live.publish(
        market.marketId,
        read.value === null
          ? this.live.atStart(market.marketId) === true
          : acceptedValue(definition, read.value.value) === 'on',
      );
    } catch {
      this.logger.warn({ msg: 'settings.register-switch-kept', marketId: market.marketId });
    }
  }

  async #followAll(): Promise<void> {
    await Promise.all(this.hosted.all().map((market) => this.follow(market)));
  }
}
