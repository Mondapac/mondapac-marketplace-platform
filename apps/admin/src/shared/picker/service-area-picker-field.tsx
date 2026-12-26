'use client';

import type { SearchSelectOption } from '@mondapac/ui';
import { localizedEntry } from '@mondapac/ui/format';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { AREAS_PATH, type AreaNames, type AreaRow } from '../../service-area-names/types.ts';
import { shortId } from '../short-id.ts';
import { PickerField, type PickerFieldProps } from './picker-field.tsx';

/** The area's name in the page's language, else in English. */
const nameOf = (area: AreaRow, locale: string): string =>
  localizedEntry(area.names, locale)?.text.name ?? area.code;

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;
/** Whether an area was saved as a UUID, before areas were named by their code: no buyer is in it. */
export const isOldArea = (code: string): boolean => UUID.test(code);

/** The Market's service areas, read once while `wanted`; the list is short, so it is read whole. */
export function useServiceAreas(wanted = true) {
  const locale = useLocale();
  const [read, setRead] = useState<AreaNames | 'loading' | 'failed'>('loading');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    void callApi<AreaNames>('GET', AREAS_PATH).then((result) => {
      if (live) setRead(result.ok ? result.body : 'failed');
    });
    return () => {
      live = false;
    };
  }, [attempt, wanted]);
  const areas = typeof read === 'string' ? null : read;
  const retry = () => {
    setRead('loading');
    setAttempt((n) => n + 1);
  };
  /** The name of an area; null while it is not known. */
  const areaNameOf = (code: string): string | null => {
    const area = areas?.areas.find((each) => each.code === code);
    return area === undefined ? null : nameOf(area, locale);
  };
  return { read, areas, retry, areaNameOf };
}

/**
 * Delivery areas an admin picks by name, each with its region and a note while nothing is delivered
 * there. A pick's id is the area's code: an area has no other id. The list is short, so it is read
 * whole; it needs `sellers.seller.view`. See {@link PickerField}.
 */
export function ServiceAreaPickerField(field: Omit<PickerFieldProps, 'kind' | 'source'>) {
  const t = useTranslations('picker');
  const locale = useLocale();
  const { read, areas, retry } = useServiceAreas();
  const offered = useMemo(
    () =>
      (areas?.areas ?? []).map((area): SearchSelectOption => ({
        value: area.code,
        label: nameOf(area, locale),
        ...(area.region === null ? {} : { description: area.region }),
        ...(area.deliveryEnabled ? {} : { note: t('area.no-delivery') }),
      })),
    [areas, locale, t],
  );
  return (
    <PickerField
      {...field}
      kind="area"
      source={{
        optionOf: (code) =>
          offered.find((option) => option.value === code) ?? {
            value: code,
            label: t('area.unnamed', { code: isOldArea(code) ? `…${shortId(code)}` : code }),
            ...(areas === null ? {} : { note: t('area.removed') }),
          },
        offered,
        loading: read === 'loading',
        failed:
          read === 'failed'
            ? {
                text: t('area.failed'),
                onRetry: retry,
              }
            : undefined,
      }}
    />
  );
}
