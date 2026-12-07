import { Global, Module } from '@nestjs/common';
import type { AppConfig } from '../config/app-config';
import { APP_CONFIG } from '../config/config.module';
import { BlockedContentScanSources } from '../content-filter/blocked-content-scan';
import { ContentFilter } from '../content-filter/content-filter';
import { LiveBlockedWords } from '../content-filter/live-blocked-words';
import { loadMarketConfigs } from './market-config';
import { MarketRegistry } from './market-registry';
import { loadServiceAreas } from './service-area-config';
import { ServiceAreaDirectory } from './service-area-directory';

/** Loads and validates Market configuration at startup; invalid configuration stops the boot. */
@Global()
@Module({
  providers: [
    {
      provide: MarketRegistry,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) =>
        new MarketRegistry(loadMarketConfigs(config.marketConfigDirs, config.hostedMarkets)),
    },
    // The live blocked words snapshot (unified blocked words, phase 2): settings publishes into it.
    {
      provide: LiveBlockedWords,
      inject: [MarketRegistry],
      useFactory: (markets: MarketRegistry) => new LiveBlockedWords(markets),
    },
    // The sources of "Scan existing content" (phase 6): modules register theirs when built.
    { provide: BlockedContentScanSources, useFactory: () => new BlockedContentScanSources() },
    {
      provide: ContentFilter,
      inject: [MarketRegistry, LiveBlockedWords],
      useFactory: (markets: MarketRegistry, live: LiveBlockedWords) =>
        new ContentFilter(markets, live),
    },
    {
      provide: ServiceAreaDirectory,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) =>
        loadServiceAreas(
          config.serviceAreaConfigDirs,
          config.hostedMarkets,
          config.serviceAreaBoundaryDirs,
        ),
    },
  ],
  exports: [
    MarketRegistry,
    ServiceAreaDirectory,
    ContentFilter,
    LiveBlockedWords,
    BlockedContentScanSources,
  ],
})
export class MarketConfigModule {}
