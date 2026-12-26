import { Fragment } from 'react';

/**
 * An email address that wraps before the @ or before a dot of the domain, never inside a word;
 * the container's break-words only breaks a single part longer than its column. It reads left to right
 * on every page, so a second line keeps its dot in front.
 */
export function EmailText({ address }: { readonly address: string }) {
  const at = address.lastIndexOf('@');
  if (at <= 0) return <bdi dir="ltr">{address}</bdi>;
  const [first, ...rest] = address.slice(at).split('.');
  return (
    <bdi dir="ltr">
      {address.slice(0, at)}
      <wbr />
      {first}
      {rest.map((part, index) => (
        <Fragment key={index}>
          <wbr />.{part}
        </Fragment>
      ))}
    </bdi>
  );
}
