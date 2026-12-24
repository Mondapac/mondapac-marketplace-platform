'use client';

import type { SearchSelectOption } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { AREAS_PATH, type AreaNames, type AreaRow } from '../../service-area-names/types.ts';
import { PickerField, type PickerFieldProps } from './picker-field.tsx';

const nameOf = (area: AreaRow, language: string): string =>
  area.names[language]?.name ?? area.names['en']?.name ?? area.code;

/**
 * Delivery areas an admin picks by name, each with its region and a note while nothing is delivered
 * there. A pick's id is the area's code: an area has no other id. The list is short, so it is read
 * whole; it needs `sellers.seller.view`. See {@link PickerField}.
 */
export function ServiceAreaPickerField(field: Omit<PickerFieldProps, 'kind' | 'source'>) {
  const t = useTranslations('picker');
  const [read, setRead] = useState<AreaNames | 'loading' | 'failed'>('loading');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    void callApi<AreaNames>('GET', AREAS_PATH).then((result) => {
      if (live) setRead(result.ok ? result.body : 'failed');
    });
    return () => {
      live = false;
    };
  }, [attempt]);
  const areas = typeof read === 'string' ? null : read;
  const offered = useMemo(
    () =>
      (areas?.areas ?? []).map((area): SearchSelectOption => ({
        value: area.code,
        label: nameOf(area, areas?.defaultLanguage ?? 'en'),
        ...(area.region === null ? {} : { description: area.region }),
        ...(area.deliveryEnabled ? {} : { note: t('area.no-delivery') }),
      })),
    [areas, t],
  );
  return (
    <PickerField
      {...field}
      kind="area"
      source={{
        optionOf: (code) =>
          offered.find((option) => option.value === code) ?? {
            value: code,
            label: t('area.unnamed', { code }),
            ...(areas === null ? {} : { note: t('area.removed') }),
          },
        offered,
        loading: read === 'loading',
        failed:
          read === 'failed'
            ? {
                text: t('area.failed'),
                onRetry: () => {
                  setRead('loading');
                  setAttempt((n) => n + 1);
                },
              }
            : undefined,
      }}
    />
  );
}
