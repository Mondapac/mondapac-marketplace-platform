'use client';

import type { MouseEvent } from 'react';
import { Button, LinkButton } from '../form/button.tsx';
import { ShellAlert } from '../shell/shell-alerts.tsx';
import { AlertStrip } from './alert-strip.tsx';
import {
  NotificationBell,
  NotificationDrawer,
  type NoticeItem,
  type NoticeListState,
  type NotificationDrawerProps,
} from './notification-drawer.tsx';
import type { FeedNotice, NoticeFeed } from './use-notice-feed.ts';

export interface NoticeCenterProps<N extends FeedNotice> {
  readonly feed: NoticeFeed<N>;
  /** Builds a drawer row from a panel notice; `now` is when its page arrived. */
  readonly toItem: (notice: N, now: number) => NoticeItem;
  readonly onOpenItem: (item: NoticeItem, event: MouseEvent<HTMLElement>) => void;
  readonly labels: NotificationDrawerProps['labels'] & {
    /** The bell's name with the count, e.g. "Notifications, 3 unread". */
    readonly bell: string;
    /** The strips that say why the sound cannot ring, each with its one action. */
    readonly problems: Readonly<
      Record<
        'signed-out' | 'offline' | 'blocked',
        { readonly title: string; readonly body: string; readonly action: string }
      >
    >;
  };
  /** The group with a quick on/off button in the drawer's header. */
  readonly quickSound?: string;
  /** Where the signed-out strip sends the person to sign in again and come back to this page. */
  readonly signInHref: (here: string) => string;
}

/** The strip under the top bar while a sound that is on cannot ring. */
function SoundProblem<N extends FeedNotice>({
  feed,
  labels,
  signInHref,
}: Pick<NoticeCenterProps<N>, 'feed' | 'labels' | 'signInHref'>) {
  const { problem } = feed;
  if (problem === null) return null;
  const { title, body, action } = labels.problems[problem];
  const block = 'w-full sm:w-auto';
  return (
    <ShellAlert>
      <AlertStrip
        // A new element per problem, so a screen reader hears each of them.
        key={problem}
        tone={problem === 'signed-out' ? 'critical' : 'attention'}
        icon={problem === 'blocked' ? 'volume-off' : 'alert-triangle'}
        title={title}
        body={body}
        action={
          problem === 'signed-out' ? (
            <LinkButton
              href={signInHref(`${window.location.pathname}${window.location.search}`)}
              className={block}
            >
              {action}
            </LinkButton>
          ) : (
            <Button
              className={block}
              variant={problem === 'blocked' ? 'primary' : 'secondary'}
              onClick={problem === 'blocked' ? feed.sound.enable : feed.checkNow}
            >
              {action}
            </Button>
          )
        }
      />
    </ShellAlert>
  );
}

/**
 * A panel's topbar notifications (packages 2 and 3; panel sound phase 1): the bell, the polite live
 * region, the drawer with this device's sound settings, and the strip under the top bar that says
 * why a sound that is on cannot ring.
 */
export function NoticeCenter<N extends FeedNotice>({
  feed,
  toItem,
  onOpenItem,
  labels,
  quickSound,
  signInHref,
}: NoticeCenterProps<N>) {
  const { page } = feed;
  const list: NoticeListState =
    page.state === 'ready'
      ? {
          kind: 'ready',
          items: page.items.map((notice) => toItem(notice, page.now)),
          hasMore: page.next !== null,
          loadingMore: page.loadingMore,
        }
      : { kind: page.state };
  return (
    <div className="flex items-center gap-1">
      <SoundProblem feed={feed} labels={labels} signInHref={signInHref} />
      <NotificationBell
        unread={feed.unread}
        expanded={feed.open}
        onClick={feed.openDrawer}
        label={labels.bell}
      />
      <span className="sr-only" aria-live="polite">
        {feed.announcement}
      </span>
      <NotificationDrawer
        open={feed.open}
        onClose={feed.close}
        unread={feed.unread}
        filter={feed.filter}
        onFilter={feed.chooseFilter}
        list={list}
        onOpenItem={onOpenItem}
        onMarkAll={feed.markAll}
        markingAll={feed.markingAll}
        onLoadMore={feed.loadMore}
        onRetry={feed.retry}
        sound={feed.sound}
        quickSound={quickSound}
        labels={labels}
      />
    </div>
  );
}
