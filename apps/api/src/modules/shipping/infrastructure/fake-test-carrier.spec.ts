import { testMarketContext } from '@mondapac/shared-kernel/testing';
import type { CarrierBookingRequest } from '../application/ports/carrier-gateway';
import type { FleetCapabilities } from '../domain/fleet';
import { FakeTestCarrier, fakeTestSettingsOf, type FakeTestSettings } from './fake-test-carrier';

// The test fleet's Market settings (`shipping.fleets.fake_test.settings`): a test Market file
// scripts a booking whose outcome is unknown, in every process that holds the fake.

const market = testMarketContext('AU', 'default');
const request = (postcode: string, reference = 'so-1') =>
  ({
    externalReference: reference,
    dropoff: { postcode },
  }) as unknown as CarrierBookingRequest;
const on = () => ({ fleet: 'fake_test' }) as FleetCapabilities;

describe('fakeTestSettingsOf', () => {
  it('reads the two settings and ignores values of the wrong shape', () => {
    expect(fakeTestSettingsOf(undefined)).toEqual({
      idempotentBooking: null,
      unavailablePostcodes: [],
    });
    expect(
      fakeTestSettingsOf({ idempotentBooking: false, unavailablePostcodes: ' 4006, 4169 ,' }),
    ).toEqual({ idempotentBooking: false, unavailablePostcodes: ['4006', '4169'] });
    expect(fakeTestSettingsOf({ idempotentBooking: 'no', unavailablePostcodes: 4006 })).toEqual({
      idempotentBooking: null,
      unavailablePostcodes: [],
    });
  });
});

describe('FakeTestCarrier with Market settings', () => {
  const carrier = (settings: FakeTestSettings) =>
    new FakeTestCarrier(on, { settingsOf: () => settings });

  it('fails a booking to a listed postcode as a fleet that went quiet, and books the rest', async () => {
    const fake = carrier({ idempotentBooking: null, unavailablePostcodes: ['4006'] });
    expect(await fake.book(market, request('4006'))).toEqual({
      ok: false,
      error: { code: 'carrier.unavailable' },
    });
    const booked = await fake.book(market, request('4000'));
    expect(booked.ok && booked.value.carrierReference).toBe('fake-so-1');
  });

  it('declares and behaves as a fleet that cannot dedupe when the Market says so', async () => {
    const fake = carrier({ idempotentBooking: false, unavailablePostcodes: [] });
    expect(fake.capabilities(market)?.idempotentBooking).toBe(false);
    const first = await fake.book(market, request('4000'));
    const second = await fake.book(market, request('4000'));
    expect(first.ok && second.ok && first.value.carrierReference).not.toBe(
      second.ok && second.value.carrierReference,
    );
  });

  it('keeps the constructor default when the Market says nothing', () => {
    expect(
      carrier({ idempotentBooking: null, unavailablePostcodes: [] }).capabilities(market)
        ?.idempotentBooking,
    ).toBe(true);
    expect(
      new FakeTestCarrier(on, {
        idempotentBooking: false,
        settingsOf: () => ({ idempotentBooking: null, unavailablePostcodes: [] }),
      }).capabilities(market)?.idempotentBooking,
    ).toBe(false);
  });
});
