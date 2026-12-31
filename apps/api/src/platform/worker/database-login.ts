import type { AppConfig } from '../config/app-config';

/**
 * The database login a process of this role has (docs/design/data/platform.md 10.8). For a command
 * that runs in the container of the api or of the worker; the roles themselves name theirs.
 */
export function databaseLoginOf({ appRole }: Pick<AppConfig, 'appRole'>): 'worker' | 'application' {
  return appRole === 'worker' ? 'worker' : 'application';
}
