import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { Icon } from '../icons/icon.tsx';

/**
 * What stands in the form's place while the Market takes no new sellers (seller sign-up journey
 * PR 0.4): a plain message, the way to sign in for a seller who already has an account, and the
 * contact page. The title can take the focus, for when sign-up closes while the form is open.
 */
export function SellerSignUpClosed({ signInUrl }: { readonly signInUrl: string }) {
  const t = useTranslations('sell');
  return (
    <>
      <div className="sg-mail">
        <span className="big" aria-hidden="true">
          <Icon name="clock" />
        </span>
        <h2 tabIndex={-1}>{t('closed.title')}</h2>
        <p className="sub">{t('closed.body')}</p>
      </div>
      <hr className="sg-sep" />
      <p className="sg-note sg-center">{t('closed.existing')}</p>
      <a className="btn" href={signInUrl}>
        {t('closed.sign-in')}
      </a>
      <p className="sg-note sg-center">
        {t.rich('closed.contact', {
          link: (chunks) => (
            <Link href="/help/contact" className="sg-tap">
              {chunks}
            </Link>
          ),
        })}
      </p>
    </>
  );
}
