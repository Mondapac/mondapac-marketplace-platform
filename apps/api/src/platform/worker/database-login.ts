import type { AppConfig } from '../config/app-config';

/**
 * The database login a process of this role has (docs/design/data/platform.md 10.8). For a command
 * that runs in the container of the api, the worker or the operator; the roles themselves name theirs.
 */
export function databaseLoginOf({
  appRole,
}: Pick<AppConfig, 'appRole'>): 'worker' | 'operator' | 'application' {
  return appRole === 'worker' || appRole === 'operator' ? appRole : 'application';
}

/** The login of an operator command, which never runs as the worker's. */
export function operatorLoginOf(config: Pick<AppConfig, 'appRole'>): 'operator' | 'application' {
  return databaseLoginOf(config) === 'operator' ? 'operator' : 'application';
}
