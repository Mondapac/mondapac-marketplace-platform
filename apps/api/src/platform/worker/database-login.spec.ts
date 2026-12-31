import { databaseLoginOf } from './database-login';

describe('databaseLoginOf', () => {
  it('is the login of its own only for the worker', () => {
    expect(databaseLoginOf({ appRole: 'worker' })).toBe('worker');
    expect(databaseLoginOf({ appRole: 'api' })).toBe('application');
    expect(databaseLoginOf({ appRole: 'photo-worker' })).toBe('application');
  });
});
