'use client';

import {
  ChangesList,
  type ChangesListContext,
  type RevisionHistorySource,
} from '../shared/revision-history/changes-list.tsx';
import { API_ATTRIBUTES, REVISION_GROUP_NAMES, type RevisionGroupName } from './types.ts';

export { changeViewOf, type ChangesListContext } from '../shared/revision-history/changes-list.tsx';

/** Where an attribute's history lives and how the attribute pages word it. */
export function attributeHistorySource(attributeId: string): RevisionHistorySource {
  return {
    base: `${API_ATTRIBUTES}/${encodeURIComponent(attributeId)}`,
    ns: 'attributes.revisions',
    listNs: 'attributes.changes-list',
    savedKey: 'admin.catalog.attribute-changes',
    exportName: 'attribute-changes',
    groups: REVISION_GROUP_NAMES,
  };
}

/** The Changes view of an attribute's History tab: the shared Changes super list. */
export function AttributeChangesList({
  attributeId,
  focus,
  context,
  onClearFocus,
}: {
  readonly attributeId: string;
  readonly focus: { readonly revision: number; readonly group: RevisionGroupName } | null;
  readonly context: ChangesListContext;
  readonly onClearFocus?: () => void;
}) {
  return (
    <ChangesList
      source={attributeHistorySource(attributeId)}
      focus={focus}
      context={context}
      {...(onClearFocus === undefined ? {} : { onClearFocus })}
    />
  );
}
