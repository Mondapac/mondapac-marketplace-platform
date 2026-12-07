import { Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { HostedMarketContexts } from '../../../platform/languages/hosted-market-contexts';
import type {
  BlockedWordArea,
  LiveBlockedWords,
} from '../../../platform/content-filter/live-blocked-words';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { loadBlockedWordsSnapshot, readListVersion } from '../application/blocked-words-list';
import type { BlockedWordTerms } from '../application/ports/blocked-word-terms';
import type { BlockedWordRepository } from '../application/ports/blocked-word.repository';

const logger = new Logger('CachedBlockedWords');

/**
 * How often each hosted Market's list version is read (one row); the whole list is read again only
 * when the version moved. A change committed on another server counts here within this time (the
 * design allows 60 s). `settings.blocked-words-changed.v1` reaches one consumer, not every server,
 * so the version is what each server follows.
 */
export const BLOCKED_WORDS_REFRESH_MS = 15_000;

/**
 * {@link BlockedWordTerms} over the live list, publishing every new version into the platform's
 * {@link LiveBlockedWords} (the content filter, blog and later the assistant read it there,
 * synchronously). Read at start-up for every hosted Market, then every
 * {@link BLOCKED_WORDS_REFRESH_MS}. A read that fails keeps the last snapshot; before the first one
 * the Market file's list stands in. Logs carry the Market only, never a word.
 */
export class CachedBlockedWords implements BlockedWordTerms, OnModuleInit, OnModuleDestroy {
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly deps: {
      readonly unitOfWork: UnitOfWork;
      readonly words: BlockedWordRepository;
    },
    private readonly live: LiveBlockedWords,
    private readonly hosted: Pick<HostedMarketContexts, 'all'>,
    private readonly refreshMs: number = BLOCKED_WORDS_REFRESH_MS,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.refreshAll();
    this.timer = setInterval(() => void this.refreshAll(), this.refreshMs);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  async termsFor(market: MarketContext, area: BlockedWordArea): Promise<readonly string[]> {
    await this.follow(market);
    return this.live.terms(market, area);
  }

  async refresh(market: MarketContext): Promise<void> {
    await this.follow(market);
  }

  /** Reads every hosted Market's version, and its list when the version moved; never throws. */
  async refreshAll(): Promise<void> {
    for (const market of this.hosted.all()) await this.follow(market);
  }

  /** The snapshot follows the list version; a store that fails keeps the last one. */
  private async follow(market: MarketContext): Promise<void> {
    try {
      const version = await readListVersion(this.deps, market);
      if (version === this.live.version(market)) return;
      this.live.publish(market, await loadBlockedWordsSnapshot(this.deps, market));
    } catch {
      logger.warn({ msg: 'settings.blocked-words.snapshot-kept', marketId: market.marketId });
    }
  }
}
