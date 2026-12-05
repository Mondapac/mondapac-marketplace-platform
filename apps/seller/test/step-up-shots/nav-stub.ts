export const useRouter = () => ({ push: () => undefined, replace: () => undefined });
export const usePathname = () => '/account/payout';
export const useSearchParams = () => new URLSearchParams(globalThis.location.search);
