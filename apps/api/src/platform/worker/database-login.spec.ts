import { databaseLoginOf, operatorLoginOf } from './database-login';

describe('databaseLoginOf', () => {
  it('is the login of its own only for the worker and the operator', () => {
    expect(databaseLoginOf({ appRole: 'worker' })).toBe('worker');
    expect(databaseLoginOf({ appRole: 'operator' })).toBe('operator');
    expect(databaseLoginOf({ appRole: 'api' })).toBe('application');
    expect(databaseLoginOf({ appRole: 'photo-worker' })).toBe('application');
  });
});

describe('operatorLoginOf', () => {
  it("never expects the worker's login of a command", () => {
    expect(operatorLoginOf({ appRole: 'operator' })).toBe('operator');
    expect(operatorLoginOf({ appRole: 'api' })).toBe('application');
    expect(operatorLoginOf({ appRole: 'worker' })).toBe('application');
  });
});
