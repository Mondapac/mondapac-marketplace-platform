'use client';

import { Tabs } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { POINTS_MEMBERS_HREF, POINTS_MEMBER_VIEW } from './members/types.ts';
import { POINTS_REPORT_HREF } from './report/types.ts';
import { POINTS_PROGRAM_HREF, POINTS_VIEW } from './types.ts';

export type PointsSection = 'program' | 'members' | 'report';

/** The pages of the points program this admin may open; one page alone needs no row. */
export function PointsSections({
  active,
  permissionKeys,
}: {
  readonly active: PointsSection;
  readonly permissionKeys: readonly string[];
}) {
  const t = useTranslations('points-program.section');
  const pages = [
    { id: 'program', href: POINTS_PROGRAM_HREF, needs: POINTS_VIEW },
    { id: 'members', href: POINTS_MEMBERS_HREF, needs: POINTS_MEMBER_VIEW },
    { id: 'report', href: POINTS_REPORT_HREF, needs: POINTS_VIEW },
  ].filter(({ needs }) => permissionKeys.includes(needs));
  if (pages.length < 2) return null;
  return (
    <Tabs
      label={t('label')}
      items={pages.map(({ id, href }) => ({ id, href, label: t(id) }))}
      activeId={active}
    />
  );
}
