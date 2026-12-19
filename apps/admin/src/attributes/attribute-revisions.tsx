'use client';

import { useMemo } from 'react';
import { RevisionHistory } from '../shared/revision-history/revision-history.tsx';
import { attributeHistorySource, type ChangesListContext } from './attribute-changes-list.tsx';

/**
 * The History tab of an attribute (revision history design, phase 1): the shared Timeline and
 * Changes super list on the attribute's history routes.
 */
export function AttributeRevisions({
  attributeId,
  list,
}: {
  readonly attributeId: string;
  /** What the Changes super list needs from the page (the Market's paging, the session). */
  readonly list: ChangesListContext;
}) {
  const source = useMemo(() => attributeHistorySource(attributeId), [attributeId]);
  return <RevisionHistory source={source} list={list} />;
}
