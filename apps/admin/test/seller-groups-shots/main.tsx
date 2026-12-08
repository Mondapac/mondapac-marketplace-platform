import { Card } from '@mondapac/ui';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { SaveGroup } from '../../src/sellers/save-group.tsx';

type Kind = 'now' | 'save' | 'own';
const tab = new URLSearchParams(window.location.search).get('s') ?? 'selling';
const g = messages.sellers.groups;
const stub = (title: string, body: string) => (
  <Card>
    <h3 className="m-0 text-base font-semibold text-ink">{title}</h3>
    <p className="m-0 mt-1 text-sm text-ink-muted">{body}</p>
  </Card>
);
const group = (kind: Kind, cards: React.ReactNode[]) => (
  <SaveGroup kind={kind} title={g[kind].title} hint={g[kind].hint}>
    {cards}
  </SaveGroup>
);
const tabs: Record<string, React.ReactNode> = {
  selling: (
    <>
      {group('now', [
        stub('Offer review', 'Trusted, full review and emergency stop switches.'),
        stub('Refund limit', 'Cap per refund; Change opens a code dialog.'),
      ])}
      {group('save', [
        stub('Activities', 'Business activities the seller carries.'),
        stub('Delivery methods', 'Methods the seller supports.'),
      ])}
    </>
  ),
  money: (
    <>
      {group('now', [stub('Payout holds', 'Place or release a hold.')])}
      {group('save', [stub('Commission rate', 'Rate override, saved with the bar.')])}
      {group('own', [stub('Payout terms', 'Own Save and security code.')])}
    </>
  ),
  plan: group('now', [
    stub('Membership', 'Change plan opens a dialog.'),
    stub('AI access', 'Switch applies at once.'),
    stub('Blog access', 'Switch asks for confirmation.'),
  ]),
};
createRoot(document.getElementById('root')!).render(
  <main className="mx-auto flex max-w-5xl flex-col gap-6 p-6">{tabs[tab]}</main>,
);
