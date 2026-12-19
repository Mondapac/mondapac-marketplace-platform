// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useKeysetPages, type KeysetPage } from './revision-facts-list.tsx';

afterEach(cleanup);

type Load = (next: number | null) => Promise<KeysetPage<number, number> | null>;

const pageOf = (items: number[], next: number | null, total: number) => ({ items, next, total });

describe('useKeysetPages', () => {
  it('reads the first page, then appends older pages in order', async () => {
    const load = vi.fn<Load>();
    load.mockResolvedValueOnce(pageOf([5, 4], 4, 5)).mockResolvedValueOnce(pageOf([3, 2], 2, 5));
    const { result } = renderHook(() => useKeysetPages(load));
    expect(result.current.state).toBe('loading');
    await waitFor(() => expect(result.current.state).toBe('ready'));
    expect(result.current.rows).toEqual([5, 4]);
    expect(result.current.hasMore).toBe(true);
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.rows).toEqual([5, 4, 3, 2]));
    expect(load).toHaveBeenLastCalledWith(4);
    expect(result.current.total).toBe(5);
  });

  it('reads an older page once when Show older is pressed twice before it arrives', async () => {
    const load = vi.fn<Load>();
    let answer: (page: KeysetPage<number, number>) => void = () => undefined;
    load
      .mockResolvedValueOnce(pageOf([5, 4], 4, 5))
      .mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const { result } = renderHook(() => useKeysetPages(load));
    await waitFor(() => expect(result.current.state).toBe('ready'));
    act(() => {
      result.current.loadMore();
      result.current.loadMore();
    });
    expect(load).toHaveBeenCalledTimes(2);
    await act(async () => {
      answer(pageOf([3], null, 5));
      await Promise.resolve();
    });
    expect(result.current.rows).toEqual([5, 4, 3]);
    expect(result.current.hasMore).toBe(false);
  });

  it('keeps the rows when an older page fails, and lets the reader try again', async () => {
    const load = vi.fn<Load>();
    load
      .mockResolvedValueOnce(pageOf([5, 4], 4, 5))
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(pageOf([3], null, 5));
    const { result } = renderHook(() => useKeysetPages(load));
    await waitFor(() => expect(result.current.state).toBe('ready'));
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.moreFailed).toBe(true));
    expect(result.current.rows).toEqual([5, 4]);
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.rows).toEqual([5, 4, 3]));
    expect(result.current.moreFailed).toBe(false);
  });

  it('shows the error state when the first page fails, and reads it again on retry', async () => {
    const load = vi.fn<Load>();
    load.mockResolvedValueOnce(null).mockResolvedValueOnce(pageOf([], null, 0));
    const { result } = renderHook(() => useKeysetPages(load));
    await waitFor(() => expect(result.current.state).toBe('error'));
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.state).toBe('ready'));
    expect(result.current.rows).toEqual([]);
  });

  it('drops an older page that arrives after the list was read again', async () => {
    const load = vi.fn<Load>();
    let late: (page: KeysetPage<number, number>) => void = () => undefined;
    load
      .mockResolvedValueOnce(pageOf([5, 4], 4, 5))
      .mockReturnValueOnce(new Promise((resolve) => (late = resolve)))
      .mockResolvedValueOnce(pageOf([9, 8], null, 2));
    const { result } = renderHook(() => useKeysetPages(load));
    await waitFor(() => expect(result.current.state).toBe('ready'));
    act(() => result.current.loadMore());
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.rows).toEqual([9, 8]));
    await act(async () => {
      late(pageOf([3], null, 5));
      await Promise.resolve();
    });
    expect(result.current.rows).toEqual([9, 8]);
    expect(result.current.loadingMore).toBe(false);
  });
});
