// The page's path and query come from the shot's own URL (`?v=` picks the view).
const params = () => new URLSearchParams(globalThis.location.search);
export const useRouter = () => ({
  push: () => undefined,
  replace: () => undefined,
  refresh: () => undefined,
});
export const usePathname = () => params().get('path') ?? '/';
export const useSearchParams = () => {
  const query = new URLSearchParams(params().get('q') ?? '');
  return query;
};
