import { useId } from 'react';
import type { ClubPlan } from '../club/club-api.ts';

/** The medal of a club level. A picture only: the level's name is always written beside it. */
export function Medal({ tone }: { readonly tone: ClubPlan['tone'] }) {
  const id = useId();
  return (
    <svg className={`rw-medal ${tone}`} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop className="rw-m1" offset="0" />
          <stop className="rw-m2" offset="1" />
        </linearGradient>
      </defs>
      <path className="rw-r1" d="M15 3h12l9 18-9 6z" />
      <path className="rw-r2" d="M49 3H37l-9 18 9 6z" />
      <circle className="rw-rim" cx="32" cy="40" r="20" fill={`url(#${id})`} />
      <circle className="rw-in" cx="32" cy="40" r="15" fill="none" />
      <path
        className="rw-star"
        d="M32 30.5l2.9 6.1 6.7.8-4.9 4.6 1.3 6.6-6-3.3-6 3.3 1.3-6.6-4.9-4.6 6.7-.8z"
      />
    </svg>
  );
}
