'use client';

import { useEffect, useState } from 'react';

/**
 * The width of the box, then its height, read with a ResizeObserver; a callback ref follows the box
 * when it remounts. Both are 0 until it is measured.
 */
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
