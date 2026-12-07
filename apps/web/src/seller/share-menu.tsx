'use client';

import { useTranslations } from 'next-intl';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../icons/icon.tsx';
import { qrPng, ShareQr } from './share-qr.tsx';

// The Share button in the seller header's actions and its menu: a QR code of the shop address with Download QR code, Copy link, WhatsApp, Email and, where the
// browser has a share sheet, More options. Esc and an outside click close it; focus returns to the
// pill on Esc and after a channel is chosen. Arrow keys, Home and End move between the items.

export function ShareMenu({ name, path }: { readonly name: string; readonly path: string }) {
  const t = useTranslations('seller');
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [origin, setOrigin] = useState('');
  const [canShare, setCanShare] = useState(false);
  const [mounted, setMounted] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const [place, setPlace] = useState<CSSProperties>({});

  // The page's own address and the share sheet exist only in the browser.
  useEffect(() => {
    setOrigin(window.location.origin);
    setMounted(true);
    setCanShare(typeof navigator.share === 'function');
  }, []);

  // The menu is drawn in a portal on <body> (position: fixed) so no stacking context of the page, such as the product cards' add buttons, can
  // cover it; its place follows the pill on scroll and resize.
  useLayoutEffect(() => {
    if (!open) return;
    const put = () => {
      const box = pill.current?.getBoundingClientRect();
      if (box === undefined) return;
      const rtl = getComputedStyle(pill.current as HTMLElement).direction === 'rtl';
      setPlace(
        rtl
          ? { top: box.bottom + 8, left: Math.max(8, box.left) }
          : { top: box.bottom + 8, right: Math.max(8, window.innerWidth - box.right) },
      );
    };
    put();
    window.addEventListener('scroll', put, true);
    window.addEventListener('resize', put);
    return () => {
      window.removeEventListener('scroll', put, true);
      window.removeEventListener('resize', put);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true });
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    const onClick = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!wrap.current?.contains(target) && !menu.current?.contains(target)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('click', onClick);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('click', onClick);
    };
  }, [open]);

  const url = `${origin}${path}`;
  /** Closes the menu and returns focus to the pill (after Esc or a chosen channel). */
  function close() {
    setOpen(false);
    pill.current?.focus({ preventScroll: true });
  }
  const text = `${t('share-text', { name })} ${url}`;

  const toggle = () => {
    setCopied(false);
    setOpen((was) => !was);
  };
  const copy = () => {
    navigator.clipboard?.writeText(url).then(
      () => setCopied(true),
      () => undefined,
    );
  };
  const download = () => {
    void qrPng(url).then((blob) => {
      if (blob === null) return;
      const href = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = href;
      link.download = `${path.replace(/^\/s\//, '') || 'shop'}-qr.png`;
      link.click();
      URL.revokeObjectURL(href);
    });
  };
  const more = () => {
    close();
    navigator.share({ title: name, text: t('share-text', { name }), url }).catch(() => undefined);
  };
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Tab') {
      setOpen(false);
      return;
    }
    const items = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next =
      event.key === 'ArrowDown'
        ? (at + 1) % items.length
        : event.key === 'ArrowUp'
          ? (at - 1 + items.length) % items.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? items.length - 1
              : -1;
    if (next < 0) return;
    event.preventDefault();
    items[next]?.focus();
  };

  return (
    <div className="shop-share" ref={wrap}>
      <button
        type="button"
        className="shop-share-btn"
        aria-label={t('share')}
        ref={pill}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={toggle}
      >
        <Icon name="share" />
        <span className="shop-share-label">{t('share')}</span>
      </button>
      {mounted
        ? createPortal(
            <div
              className="shop-share-menu"
              style={place}
              id={menuId}
              role="menu"
              aria-label={t('share-menu')}
              ref={menu}
              hidden={!open}
              onKeyDown={move}
            >
              {origin === '' ? null : (
                <div className="shop-share-qr" role="none">
                  <ShareQr text={url} label={t('qr-label', { name })} />
                  <span>{t('qr-caption')}</span>
                </div>
              )}
              <button type="button" role="menuitem" onClick={download}>
                <Icon name="download" />
                {t('download-qr')}
              </button>
              <button type="button" role="menuitem" onClick={copy}>
                <Icon name={copied ? 'check' : 'copy'} />
                {copied ? t('link-copied') : t('copy-link')}
              </button>
              <a
                role="menuitem"
                href={`https://wa.me/?text=${encodeURIComponent(text)}`}
                target="_blank"
                rel="noopener noreferrer"
                onClick={close}
              >
                <Icon name="chat" />
                {t('whatsapp')}
              </a>
              <a
                role="menuitem"
                href={`mailto:?subject=${encodeURIComponent(t('share-subject', { name }))}&body=${encodeURIComponent(text)}`}
                onClick={close}
              >
                <Icon name="mail" />
                {t('email')}
              </a>
              {canShare ? (
                <button type="button" role="menuitem" onClick={more}>
                  <Icon name="share" />
                  {t('more-options')}
                </button>
              ) : null}
            </div>,
            document.body,
          )
        : null}
      <span className="sr-only" role="status">
        {copied ? t('link-copied') : ''}
      </span>
    </div>
  );
}
