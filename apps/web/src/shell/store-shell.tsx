import type { ReactNode } from 'react';
import { PreviewFragmentStrip } from '../assistant/preview-strip.tsx';
import { AssistantGate } from '../assistant/assistant-gate.tsx';
import type { AssistantBase } from '../assistant/assistant.ts';
import { AccountDrawer } from '../account/account-drawer.tsx';
import { LoginModal } from '../account/login-modal.tsx';
import { SocialReturnNote } from '../account/social-return.tsx';
import { CartDrawer } from '../cart/cart-drawer.tsx';
import { ConsentBar } from '../consent/consent-bar.tsx';
import { mustAsk, type Consent } from '../consent/consent.ts';
import { OneTap, type OneTapMark } from '../one-tap/one-tap.tsx';
import { DeliverModal } from '../delivery/deliver-modal.tsx';
import type { DeliverTo } from '../delivery/deliver-to.ts';
import { InviteJoiner } from '../invite/invite-ui.tsx';
import { OfflineBanner } from '../errors/offline-banner.tsx';
import type {
  CartSource,
  CheckoutCustomer,
  DeliveryLocatorSource,
  StorefrontContent,
} from '../storefront/types.ts';
import { BrowsePanel } from './browse-panel.tsx';
import { FocusHeader } from './checkout-focus.tsx';
import { PromoPopup } from '../popup/promo-popup.tsx';
import { ReviewReminder } from '../reviews/review-reminder.tsx';
import { Dock } from './dock.tsx';
import { Footer } from './footer.tsx';
import { Header } from './header.tsx';
import { PageFrame } from './page-frame.tsx';
import { Rail } from './rail.tsx';
import { SearchView } from './search-view.tsx';
import { ShellProgress } from './shell-progress.tsx';
import type { MegaMenuAnswer } from '../storefront/mega-menu.ts';
import type { Departments, LiveCart } from '../cart/live-cart.ts';
import { StoreProvider, type PhotoBase } from './store-context.tsx';
import { SupportEmailProvider } from './support-email.tsx';
import { TabBar } from './tab-bar.tsx';

/** The locked frame of every buyer page: header, side rail, footer, the cookie bar and the bottom bar, overlays (the cart drawer, the log-in dialog and the account menu among them) and the buyer assistant when it is on. */
export function StoreShell({
  content,
  cartSource,
  liveCart = null,
  photoBase = null,
  departments = {},
  locator,
  deliverTo,
  deliverGuess = null,
  consent,
  analyticsAvailable = false,
  campaignsAvailable = false,
  googleAvailable = false,
  oneTap = null,
  signIn,
  customer = null,
  live = false,
  assistant = null,
  megaMenu,
  languages,
  children,
}: {
  readonly content: StorefrontContent;
  readonly cartSource: CartSource;
  /** Live: the buyer's cart as this page's server read it; null reads it in the browser. */
  readonly liveCart?: LiveCart | null;
  readonly photoBase?: PhotoBase | null;
  /** Department slug by category id: the picture of a cart line without a photo. */
  readonly departments?: Departments;
  readonly locator: DeliveryLocatorSource;
  readonly deliverTo: DeliverTo | null;
  /** The approximate area from the edge's location headers, when nothing is confirmed. */
  readonly deliverGuess?: DeliverTo | null;
  readonly consent: Consent | null;
  /** The Market has a GA4 measurement ID: the cookie bar offers analytics too. */
  readonly analyticsAvailable?: boolean;
  /** The Market counts the sales of campaign links: the cookie bar asks about it too. */
  readonly campaignsAvailable?: boolean;
  /** Quick sign-in with Google is on: the cookie bar asks about it too. */
  readonly googleAvailable?: boolean;
  /** This document may load Google One Tap; null: it never does. */
  readonly oneTap?: OneTapMark | null;
  /** The account the sample log-in signs in to, until customer sessions are wired. */
  readonly signIn: CheckoutCustomer;
  /** The signed-in customer when this page's server read it; null: the browser asks. */
  readonly customer?: CheckoutCustomer | null;
  /** The storefront talks to the API: sign-in, sign-out and the session are real. */
  readonly live?: boolean;
  /** What the server knows of the buyer assistant; null (off) renders nothing. The browser asks the rest. */
  readonly assistant?: AssistantBase | null;
  /** The mega menu of the first page; absent or with no menu draws no bar. */
  readonly megaMenu?: MegaMenuAnswer | undefined;
  /** The languages of the header's picker; absent or empty draws none. */
  readonly languages?: readonly string[];
  readonly children: ReactNode;
}) {
  const consentPending = mustAsk(consent, campaignsAvailable, googleAvailable);
  return (
    <StoreProvider
      cartSource={cartSource}
      initialLiveCart={liveCart}
      photoBase={photoBase}
      departments={departments}
      initialDeliverTo={deliverTo}
      deliverGuess={deliverGuess}
      initialCustomer={customer}
      live={live}
    >
      <SupportEmailProvider email={content.supportEmail ?? null}>
        <div className="page">
          <ShellProgress />
          <BrowsePanel
            categories={content.categories}
            shortcuts={content.shortcuts}
            links={content.leftMenu}
          />
          <CartDrawer />
          <DeliverModal source={locator} />
          <LoginModal customer={signIn} />
          <AccountDrawer />
          <SearchView popular={content.popularSearches} />
          <PageFrame>
            <Header
              delivery={content.delivery}
              logo={content.logo}
              megaMenu={megaMenu}
              {...(languages === undefined ? {} : { languages })}
            />
            <FocusHeader />
            <div className="body">
              <Rail links={content.leftMenu} />
              <main className="main" id="main">
                <OfflineBanner />
                <SocialReturnNote />
                <InviteJoiner />
                <ReviewReminder />
                {children}
              </main>
            </div>
            <Footer
              area={content.delivery.label}
              details={content.footer}
              logo={content.logo}
              {...(content.footerPage === undefined ? {} : { page: content.footerPage })}
              supportEmail={content.supportEmail ?? null}
            />
            <Dock>
              <ConsentBar
                initial={consent}
                analyticsAvailable={analyticsAvailable}
                campaignsAvailable={campaignsAvailable}
                googleAvailable={googleAvailable}
              />
              <TabBar />
            </Dock>
          </PageFrame>
          {/* Outside the page frame: a modal popup makes the page inert, never itself. */}
          <PromoPopup consentPending={consentPending} />
          {live ? (
            <OneTap
              mark={oneTap}
              agreed={consent?.google === true}
              consentPending={consentPending}
            />
          ) : null}
          <PreviewFragmentStrip />
          {assistant ? (
            <AssistantGate base={assistant} remember={consent?.personalization === true} />
          ) : null}
        </div>
      </SupportEmailProvider>
    </StoreProvider>
  );
}
