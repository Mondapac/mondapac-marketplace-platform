'use client';

import { useEffect, useState } from 'react';

/** The width (and the height) of the box, read with a ResizeObserver; a callback ref follows the box when it remounts. */
export function useWidth() {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  const [height, setHeight] = useState(0);
  useEffect(() => {
    if (el === null) return;
    setWidth(el.clientWidth);
    setHeight(el.clientHeight);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const box = entries[0]?.contentRect;
      if (box === undefined) return;
      setWidth(Math.floor(box.width));
      setHeight(Math.floor(box.height));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [setEl, width, height] as const;
}
