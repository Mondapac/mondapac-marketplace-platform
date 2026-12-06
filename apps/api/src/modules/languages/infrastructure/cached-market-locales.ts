import { Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { MarketLocales } from '../../../platform/languages/market-locales';
import type { HostedMarketContexts } from '../../../platform/languages/hosted-market-contexts';
import type { LanguagesDependencies } from '../application/languages-dependencies';
import { readMarketLanguagesStrict } from '../application/languages-flow';

const logger = new Logger('CachedMarketLocales');

/** How often each hosted Market's languages are read again (a change shows within this time). */
export const MARKET_LOCALES_REFRESH_MS = 5_000;

interface Snapshot {
  readonly writable: readonly string[];
  readonly published: readonly string[];
}

/**
 * {@link MarketLocales} over the languages store (plus the languages the Market file lists, which
 * stay writable): read once at start-up for every hosted Market,
 * then again every {@link MARKET_LOCALES_REFRESH_MS}. A read that fails keeps the last answer (the
 * first answer is the default language alone), so a store outage never widens or empties the list.
 */
export class CachedMarketLocales implements MarketLocales, OnModuleInit, OnModuleDestroy {
  private readonly snapshots = new Map<string, Snapshot>();
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly deps: Pick<LanguagesDependencies, 'unitOfWork' | 'languages' | 'defaults'>,
    private readonly hosted: Pick<HostedMarketContexts, 'all'>,
    /** The languages the Market file lists besides the default (`supportedLocales`), if any. */
    private readonly configured: (market: MarketContext) => readonly string[] = () => [],
    private readonly refreshMs: number = MARKET_LOCALES_REFRESH_MS,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.refresh();
    this.timer = setInterval(() => void this.refresh(), this.refreshMs);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  writable(market: MarketContext): readonly string[] {
    const known = this.snapshots.get(market.marketId);
    if (known !== undefined) return known.writable;
    const [first] = this.fallback(market);
    return [first!, ...this.configured(market).filter((language) => language !== first)];
  }

  published(market: MarketContext): readonly string[] {
    return this.snapshots.get(market.marketId)?.published ?? this.fallback(market);
  }

  /** Reads every hosted Market again; never throws. */
  async refresh(): Promise<void> {
    for (const market of this.hosted.all()) {
      try {
        const [writable, published] = await Promise.all([
          readMarketLanguagesStrict(this.deps, market, ['draft', 'published']),
          readMarketLanguagesStrict(this.deps, market, ['published']),
        ]);
        // A language the Market file already lists stays writable (a floor, never a removal).
        const floor = this.configured(market).filter((language) => !writable.includes(language));
        this.snapshots.set(market.marketId, { writable: [...writable, ...floor], published });
      } catch {
        logger.warn({ msg: 'languages.snapshot-kept', marketId: market.marketId });
      }
    }
  }

  private fallback(market: MarketContext): readonly string[] {
    return [this.deps.defaults.defaultLanguage(market)];
  }
}
