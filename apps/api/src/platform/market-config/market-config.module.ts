import type { MarketId } from '@mondapac/shared-kernel';
import { Global, Module } from '@nestjs/common';
import type { AppConfig } from '../config/app-config';
import { APP_CONFIG } from '../config/config.module';
import { BlockedContentScanSources } from '../content-filter/blocked-content-scan';
import { RetentionCounters } from '../retention/retention-periods';
import { ContentFilter } from '../content-filter/content-filter';
import { LiveBlockedWords } from '../content-filter/live-blocked-words';
import { LiveMailSendingSwitch } from '../mail/live-mail-sending-switch';
import { LiveBusinessRegisterSwitch } from './business-register-switch';
import { LiveCourierSwitches } from './courier-switches';
import { loadMarketConfigs } from './market-config';
import { MarketRegistry } from './market-registry';
import { loadServiceAreaConfig, type ServiceAreaConfig } from './service-area-config';
import { ServiceAreaDirectory } from './service-area-directory';
import { configuredFleetsByArea } from './service-area-fleets';
import { ServiceAreaSeeds } from './service-area-store';
import { PostalAreaOutlines } from './service-area-outline';
import { MarketMapFiles } from './market-map-files';
import { SERVICE_AREA_READER } from './service-area-reader';
import { PersistenceModule } from '../persistence/persistence.module';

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
    // Whether each Market asks its business register: settings publishes the admins' switch into it.
    {
      provide: LiveBusinessRegisterSwitch,
      inject: [MarketRegistry],
      useFactory: (markets: MarketRegistry) => new LiveBusinessRegisterSwitch(markets),
    },
    // Whether each courier takes new orders: settings publishes the admins' switches into it.
    {
      provide: LiveCourierSwitches,
      inject: [MarketRegistry],
      useFactory: (markets: MarketRegistry) => new LiveCourierSwitches(markets),
    },
    // Whether each Market's email goes out through Amazon SES: the same, asked by the mail adapter.
    LiveMailSendingSwitch,
    // The sources of "Scan existing content" (phase 6): modules register theirs when built.
    { provide: BlockedContentScanSources, useFactory: () => new BlockedContentScanSources() },
    // What a shorter retention period would delete (ADR-0076): modules register their counts when built.
    { provide: RetentionCounters, useFactory: () => new RetentionCounters() },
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
    // The configuration's directory: the seed's source and the cross-area lanes (ADR-0060
    // decision 9). Not exported: every module asks the reader, which reads the store.
    {
      provide: ServiceAreaDirectory,
      inject: [SERVICE_AREA_CONFIG],
      useFactory: (config: ServiceAreaConfig) => config.directory,
    },
    PersistenceModule.serviceAreaReader(),
    // The seed of the ServiceArea store (ADR-0060 decision 1), read by `sellers.seed-service-areas`.
    {
      provide: ServiceAreaSeeds,
      inject: [SERVICE_AREA_CONFIG, MarketRegistry],
      useFactory: (config: ServiceAreaConfig, markets: MarketRegistry) =>
        config.seeds.withFleets((marketId) =>
          configuredFleetsByArea(markets.get(marketId as MarketId)),
        ),
    },
    // The outline builder of the admin area form (ADR-0060 decision 6): reads the bundled
    // postal-area file of a Market on each check or save, never at boot.
    {
      provide: PostalAreaOutlines,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => new PostalAreaOutlines(config.postalAreaDirs),
    },
    // The light map index of the seller map (ADR-0074 decision 4): read at the first map request.
    {
      provide: MarketMapFiles,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => new MarketMapFiles(config.marketMapDirs),
    },
  ],
  exports: [
    MarketRegistry,
    PostalAreaOutlines,
    MarketMapFiles,
    SERVICE_AREA_READER,
    ServiceAreaSeeds,
    ContentFilter,
    LiveBlockedWords,
    LiveBusinessRegisterSwitch,
    LiveCourierSwitches,
    LiveMailSendingSwitch,
    BlockedContentScanSources,
    RetentionCounters,
  ],
})
export class MarketConfigModule {}
