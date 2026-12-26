'use client';

import { useLocale, useTranslations } from 'next-intl';
import { listText } from '../../shared/intl.ts';
import type { PageVersion, VersionChangeCounts, VersionChangeLine } from './page-types.ts';

const COUNT_KEYS: readonly (readonly [keyof VersionChangeCounts, string])[] = [
  ['sectionsAdded', 'sections-added'],
  ['sectionsRemoved', 'sections-removed'],
  ['sectionsChanged', 'sections-changed'],
  ['modulesAdded', 'modules-added'],
  ['modulesRemoved', 'modules-removed'],
  ['modulesChanged', 'modules-changed'],
  ['modulesSwitched', 'modules-switched'],
  ['modulesMoved', 'modules-moved'],
];

/**
 * The words of the Versions tab's change summaries and lines. A line names what changed and the
 * settings that differ, never their values.
 */
export function useVersionWording() {
  const locale = useLocale();
  const t = useTranslations('content.pages.versions');
  const modules = useTranslations('content.pages.editor.module');
  const slots = useTranslations('content.pages.editor.slot');
  const fields = useTranslations('content.pages.versions.field');

  const moduleName = (key: string | null): string =>
    key !== null && modules.has(key) ? modules(key) : (key ?? '');
  const slotName = (key: string | null): string =>
    key !== null && slots.has(key) ? slots(key) : (key ?? '');
  const fieldNames = (names: readonly string[]): string =>
    listText(
      names.map((name) => (fields.has(name) ? fields(name) : name)),
      locale,
    );

  /** One line for a card: "1 section added, 2 modules changed", or why there is nothing to count. */
  function summary(version: PageVersion): string {
    const changes = version.changes;
    if (changes === undefined) return '';
    const parts = COUNT_KEYS.flatMap(([field, key]) =>
      changes.counts[field] > 0 ? [t(`summary.${key}`, { count: changes.counts[field] })] : [],
    );
    if (changes.counts.settingsChanged > 0) parts.push(t('summary.settings'));
    if (version.baseline === true) {
      return changes.total === 0
        ? t('summary.first-empty')
        : t('summary.first', { n: changes.total });
    }
    return parts.length === 0 ? t('summary.none') : listText(parts, locale);
  }

  /** The sentence for one change. */
  function line(entry: VersionChangeLine): string {
    const module = moduleName(entry.module);
    const slot = slotName(entry.slot);
    const name = entry.name ?? '';
    switch (entry.kind) {
      case 'section-added':
        return name === '' ? t('line.section-added') : t('line.section-added-named', { name });
      case 'section-removed':
        return name === '' ? t('line.section-removed') : t('line.section-removed-named', { name });
      case 'section-changed':
        return t(name === '' ? 'line.section-changed' : 'line.section-changed-named', {
          name,
          fields: fieldNames(entry.fields),
        });
      case 'module-added':
        return t('line.module-added', { module, slot });
      case 'module-removed':
        return t('line.module-removed', { module, slot });
      case 'module-changed':
        return t('line.module-changed', { module, slot, fields: fieldNames(entry.fields) });
      case 'module-switched':
        return t('line.module-switched', { module, slot });
      case 'module-moved':
        return t('line.module-moved', { module, slot });
      case 'settings-changed':
        return t('line.settings-changed', { fields: fieldNames(entry.fields) });
      default:
        return t('line.unknown');
    }
  }

  return { summary, line };
}
