'use client';

import { Badge, Banner, Button } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { callApi } from '../../api/client.ts';
import { formatInstantInZone } from '../../shared/format.ts';
import {
  RANGES,
  durationParts,
  rowState,
  type FleetBoard,
  type FleetBoardRow,
  type Range,
} from './fleet-board-types.ts';

const P = 'shipments.fleet-board';

/** The Fleet board: per fleet, how its deliveries are going (desktop table, phone cards). */
export function FleetBoardView({ zone }: { readonly zone: string }) {
  const t = useTranslations();
  const locale = useLocale();
  const [range, setRange] = useState<Range>('today');
  const [board, setBoard] = useState<FleetBoard | null>(null);
  const [failed, setFailed] = useState(false);

  // Only the answer of the latest request is shown: a slow answer of the earlier period must not
  // replace the one of the period now chosen.
  const latest = useRef(0);
  const load = useCallback(async (wanted: Range) => {
    const mine = ++latest.current;
    setFailed(false);
    const result = await callApi<FleetBoard>('GET', `shipping/admin/fleet-board?range=${wanted}`);
    if (mine !== latest.current) return;
    if (result.ok) setBoard(result.body);
    else setFailed(true);
  }, []);

  useEffect(() => {
    void load(range);
  }, [load, range]);

  const duration = (minutes: number | null) => {
    const parts = durationParts(minutes);
    if (parts === null) return t(`${P}.median-none`);
    return parts.hours === 0
      ? t(`${P}.duration-minutes`, { minutes: parts.minutes })
      : t(`${P}.duration-hours`, { hours: parts.hours, minutes: parts.minutes });
  };
  const feed = (row: FleetBoardRow) => (
    <span className="flex flex-col gap-0.5">
      <span>{t(`${P}.feed-${row.feed}`)}</span>
      <span className="text-xs text-fg-muted">
        {row.lastFeedAt === null
          ? t(`${P}.feed-never`)
          : t(`${P}.feed-last`, { time: formatInstantInZone(row.lastFeedAt, locale, zone) })}
      </span>
    </span>
  );
  const text = (row: FleetBoardRow) =>
    rowState(row) === 'inactive' ? t(`${P}.inactive`) : t(`${P}.empty-${range}`);

  if (failed) {
    return (
      <Banner tone="critical">
        <span>{t(`${P}.failed`)}</span>{' '}
        <Button variant="secondary" onClick={() => void load(range)}>
          {t(`${P}.retry`)}
        </Button>
      </Banner>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <div role="group" aria-label={t(`${P}.range-label`)} className="flex gap-2">
        {RANGES.map((value) => (
          <Button
            key={value}
            variant={value === range ? 'primary' : 'secondary'}
            aria-pressed={value === range}
            onClick={() => setRange(value)}
          >
            {t(`${P}.range.${value}`)}
          </Button>
        ))}
      </div>
      {board === null ? (
        <div role="status" aria-label={t(`${P}.loading`)} className="flex flex-col gap-3">
          {[0, 1, 2, 3].map((index) => (
            <div key={index} className="h-12 animate-pulse rounded-lg bg-muted" />
          ))}
        </div>
      ) : (
        <>
          <div className="hidden overflow-x-auto rounded-lg border border-line sm:block">
            <table className="w-full text-start text-sm">
              <thead className="bg-muted text-fg-secondary">
                <tr>
                  <th scope="col" className="px-4 py-3 text-start font-medium">
                    {t(`${P}.col.fleet`)}
                  </th>
                  <th scope="col" className="px-4 py-3 text-end rtl:text-start font-medium">
                    {t(`${P}.col.active`)}
                  </th>
                  <th scope="col" className="px-4 py-3 text-end rtl:text-start font-medium">
                    {t(`${P}.col.problems`)}
                  </th>
                  <th scope="col" className="px-4 py-3 text-end rtl:text-start font-medium">
                    {t(`${P}.col.no-update`, { minutes: board.noUpdateMinutes })}
                  </th>
                  <th scope="col" className="px-4 py-3 text-start font-medium">
                    {t(`${P}.col.median`)}
                  </th>
                  <th scope="col" className="px-4 py-3 text-start font-medium">
                    {t(`${P}.col.feed`)}
                  </th>
                </tr>
              </thead>
              <tbody>
                {board.fleets.map((row) => {
                  const state = rowState(row);
                  return (
                    <tr key={row.fleet} className="border-t border-line-row">
                      <th scope="row" className="px-4 py-3 text-start font-medium">
                        {row.displayName}
                      </th>
                      {state === 'numbers' ? (
                        <>
                          <td className="px-4 py-3 text-end rtl:text-start tabular-nums">
                            {row.active}
                          </td>
                          <td className="px-4 py-3 text-end rtl:text-start tabular-nums">
                            {row.problems > 0 ? (
                              <Badge tone="critical">{row.problems}</Badge>
                            ) : (
                              row.problems
                            )}
                          </td>
                          <td className="px-4 py-3 text-end rtl:text-start tabular-nums">
                            {row.noUpdate > 0 ? (
                              <Badge tone="attention">{row.noUpdate}</Badge>
                            ) : (
                              row.noUpdate
                            )}
                          </td>
                          <td className="px-4 py-3">
                            {duration(row.medianBookedToDeliveredMinutes)}
                          </td>
                          <td className="px-4 py-3">{feed(row)}</td>
                        </>
                      ) : (
                        <td colSpan={5} className="px-4 py-3 text-fg-muted">
                          {text(row)}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <ul className="flex flex-col gap-3 sm:hidden">
            {board.fleets.map((row) => {
              const state = rowState(row);
              return (
                <li key={row.fleet} className="rounded-lg border border-line p-4">
                  <h2 className="text-base font-medium">{row.displayName}</h2>
                  {state === 'numbers' ? (
                    <dl className="mt-3 grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-2 text-sm">
                      <dt className="text-fg-muted">{t(`${P}.col.active`)}</dt>
                      <dd className="text-end rtl:text-start tabular-nums">{row.active}</dd>
                      <dt className="text-fg-muted">{t(`${P}.col.problems`)}</dt>
                      <dd className="text-end rtl:text-start tabular-nums">
                        {row.problems > 0 ? (
                          <Badge tone="critical">{row.problems}</Badge>
                        ) : (
                          row.problems
                        )}
                      </dd>
                      <dt className="text-fg-muted">
                        {t(`${P}.col.no-update`, { minutes: board.noUpdateMinutes })}
                      </dt>
                      <dd className="text-end rtl:text-start tabular-nums">
                        {row.noUpdate > 0 ? (
                          <Badge tone="attention">{row.noUpdate}</Badge>
                        ) : (
                          row.noUpdate
                        )}
                      </dd>
                      <dt className="text-fg-muted">{t(`${P}.col.median`)}</dt>
                      <dd className="text-end rtl:text-start">
                        {duration(row.medianBookedToDeliveredMinutes)}
                      </dd>
                      <dt className="text-fg-muted">{t(`${P}.col.feed`)}</dt>
                      <dd className="text-end rtl:text-start">{feed(row)}</dd>
                    </dl>
                  ) : (
                    <p className="mt-2 text-sm text-fg-muted">{text(row)}</p>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
