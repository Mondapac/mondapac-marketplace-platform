import { devNull } from 'node:os';
import type { INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import pino from 'pino';
import { AppModule } from '../../src/app.module';
import {
  POPUP_OFFERS,
  POPUP_STATS,
  type PopupOffersRegistry,
  type PopupStatsRegistry,
} from '../../src/modules/storefront';
import { testAppConfig } from '../support/test-config';

// Storefront cannot import promotions (a module cycle through engagement), so promotions
// registers itself as the source of a popup's offers. This test is what keeps a lost registration
// from silently hiding every offer popup for ever: in the booted graph the source is bound.

describe('the offers behind a storefront popup, in the booted application', () => {
  let graph: INestApplicationContext;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        AppModule.register({
          config: testAppConfig({ APP_ROLE: 'api' }),
          logDestination: pino.destination(devNull),
        }),
      ],
    }).compile();
    graph = await moduleRef.init();
  });

  afterAll(async () => {
    await graph.close();
  });

  it('has promotions registered as the source of the offers', () => {
    expect(graph.get<PopupOffersRegistry>(POPUP_OFFERS, { strict: false }).bound).toBe(true);
  });

  it('has engagement registered as the source of the views of the popups list', () => {
    expect(graph.get<PopupStatsRegistry>(POPUP_STATS, { strict: false }).bound).toBe(true);
  });
});
