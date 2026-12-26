const router = {
  push: () => undefined,
  replace: () => undefined,
  prefetch: () => undefined,
  refresh: () => undefined,
  back: () => undefined,
};
export const useRouter = () => router;
export const usePathname = () => '/';
export const useSearchParams = () => new URLSearchParams();
export const useParams = () => ({});
export const redirect = () => undefined;
