import type { FactoryProvider } from '@nestjs/common';
import { SETTINGS_FACADE, type SettingsFacade } from '../../settings';
import {
  ADVISER_TOPICS_FACADE,
  type AdviserTopicsFacade,
} from '../../tax/contracts/adviser-topics.contract';
import {
  OWN_TAX_STATUS_FACADE,
  type OwnTaxStatusFacade,
} from '../../tax/contracts/own-tax-status.contract';
import { MARKET_ZONE, type MarketZone } from '../application/ports/market-zone';
import { OWN_TAX_SOURCES, type OwnTaxSources } from '../application/ports/own-tax-sources';
import { FacadeOwnTaxSources } from './facade-own-tax-sources';

/** A file of its own: with its adapter it is all of reporting that may name Mondapac's own tax status. */
export const ownTaxProviders: readonly FactoryProvider[] = [
  {
    provide: OWN_TAX_SOURCES,
    inject: [OWN_TAX_STATUS_FACADE, ADVISER_TOPICS_FACADE, SETTINGS_FACADE, MARKET_ZONE],
    useFactory: (
      own: OwnTaxStatusFacade,
      topics: AdviserTopicsFacade,
      settings: SettingsFacade,
      zone: MarketZone,
    ): OwnTaxSources => new FacadeOwnTaxSources(own, topics, settings, zone),
  },
];
