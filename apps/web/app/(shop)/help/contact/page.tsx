import { getTranslations } from 'next-intl/server';
import { InfoRoute, infoMetadata } from '../../../../src/info/info-route.tsx';
import { ContactForm } from '../../../../src/help/contact-form.tsx';
import { isContactTopic, isOrderHelpReason } from '../../../../src/help/contact-topics.ts';
import { isOrderReference, isPartReference } from '../../../../src/account/order-reference.ts';

export const generateMetadata = () => infoMetadata('help-contact');

// The contact page: the admin's text, then the "Send us a message" form, which works even before
// the text is published. ?order, ?topic and ?reason (from the "Help with order" box) fill it in;
// a value of the wrong shape is ignored.
type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default function HelpContactPage(
  props: { readonly searchParams?: SearchParams } | undefined,
) {
  return <HelpContactPageBody searchParams={props?.searchParams} />;
}

async function HelpContactPageBody({
  searchParams,
}: {
  readonly searchParams?: SearchParams | undefined;
}) {
  const params = (await searchParams) ?? {};
  const order = params['order'];
  const topic = params['topic'];
  const reason = params['reason'];
  const t = await getTranslations('help-contact');
  return (
    <InfoRoute
      page="help-contact"
      bottom={
        <ContactForm
          orderReference={
            typeof order === 'string' && (isOrderReference(order) || isPartReference(order))
              ? order
              : ''
          }
          topic={isContactTopic(topic) ? topic : ''}
          opening={isOrderHelpReason(reason) ? `${t(`reason.${reason}`)}. ` : ''}
        />
      }
    />
  );
}
