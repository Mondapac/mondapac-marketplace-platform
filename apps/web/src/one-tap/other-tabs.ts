// The API keeps one try per browser (its two cookies), while each tab counts its own visit. So a tab
// that asks tells the others: they take Google's window away, and with a press here also their own
// "Create your account?", which would otherwise make the account of the newer press. Nothing is
// stored, and nothing about the buyer is sent. Where the browser has no such channel, an older window
// gives an error, never another account than the API's cookie holds.

/** `asking`: a new try began, or the consent was withdrawn. `pressed`: Google answered here. */
export type TabNews = 'asking' | 'pressed';

const NAME = 'mp-one-tap';
/** This document: a channel also hears what another channel of its own page says. */
const HERE = String(Math.random());
const channel = (): BroadcastChannel | null =>
  typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(NAME);

export function tellOtherTabs(news: TabNews): void {
  const to = channel();
  to?.postMessage({ from: HERE, news });
  to?.close();
}

/** Hears what other tabs say; answers how to stop. */
export function hearOtherTabs(hear: (news: TabNews) => void): () => void {
  const from = channel();
  if (from === null) return () => undefined;
  from.onmessage = ({ data }: MessageEvent<{ from: string; news: TabNews }>) => {
    if (data.from !== HERE) hear(data.news);
  };
  return () => from.close();
}
