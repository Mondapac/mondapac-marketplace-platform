export const useRouter = () => ({ push: () => undefined, replace: () => undefined });
export const usePathname = () => '/offers';
export const useSearchParams = () => new URLSearchParams(globalThis.location.search);
