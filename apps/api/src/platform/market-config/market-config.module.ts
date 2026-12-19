import { Global, Module } from '@nestjs/common';
import type { AppConfig } from '../config/app-config';
import { APP_CONFIG } from '../config/config.module';
import { BlockedContentScanSources } from '../content-filter/blocked-content-scan';
import { ContentFilter } from '../content-filter/content-filter';
import { LiveBlockedWords } from '../content-filter/live-blocked-words';
import { loadMarketConfigs } from './market-config';
import { MarketRegistry } from './market-registry';
import { loadServiceAreaConfig, type ServiceAreaConfig } from './service-area-config';
import { ServiceAreaDirectory } from './service-area-directory';
import { ServiceAreaSeeds } from './service-area-store';

/** The checked service-area configuration, read once at boot (private to this module). */
const SERVICE_AREA_CONFIG = Symbol('SERVICE_AREA_CONFIG');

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
      provide: SERVICE_AREA_CONFIG,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) =>
        loadServiceAreaConfig(
          config.serviceAreaConfigDirs,
          config.hostedMarkets,
          config.serviceAreaBoundaryDirs,
        ),
    },
    {
      provide: ServiceAreaDirectory,
      inject: [SERVICE_AREA_CONFIG],
      useFactory: (config: ServiceAreaConfig) => config.directory,
    },
    // The seed of the ServiceArea store (ADR-0060 decision 1), read by `sellers.seed-service-areas`.
    {
      provide: ServiceAreaSeeds,
      inject: [SERVICE_AREA_CONFIG],
      useFactory: (config: ServiceAreaConfig) => config.seeds,
    },
  ],
  exports: [
    MarketRegistry,
    ServiceAreaDirectory,
    ServiceAreaSeeds,
    ContentFilter,
    LiveBlockedWords,
    BlockedContentScanSources,
  ],
})
export class MarketConfigModule {}
