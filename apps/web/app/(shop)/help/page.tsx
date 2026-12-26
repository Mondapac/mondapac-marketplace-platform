import { InfoRoute, infoMetadata } from '../../../src/info/info-route.tsx';
import { OrderHelp } from '../../../src/help/order-help.tsx';
import { isOrderReference, isPartReference } from '../../../src/account/order-reference.ts';

export const generateMetadata = () => infoMetadata('help');

// /help?order=REF (the order page's "Get help with this order") opens with the "Help with order"
// box; a value not shaped like an order or part reference is ignored.
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default function HelpPage(props: { readonly searchParams?: SearchParams } | undefined) {
  return <HelpPageBody searchParams={props?.searchParams} />;
}

async function HelpPageBody({
  searchParams,
}: {
  readonly searchParams?: SearchParams | undefined;
}) {
  const order = ((await searchParams) ?? {})['order'];
  const reference =
    typeof order === 'string' && (isOrderReference(order) || isPartReference(order)) ? order : null;
  return (
    <InfoRoute
      page="help"
      top={reference === null ? undefined : <OrderHelp reference={reference} />}
    />
  );
}
