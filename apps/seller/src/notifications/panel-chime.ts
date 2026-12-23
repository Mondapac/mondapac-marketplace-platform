import { createChime, type Chime } from '@mondapac/ui';

let chime: Chime | undefined;

/**
 * One for the panel, not one per page: moving to another page neither cuts a ring nor asks again,
 * and a test on the settings page lets the bell ring too.
 */
export const panelChime = (): Chime => (chime ??= createChime());
