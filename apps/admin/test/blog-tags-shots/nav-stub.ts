export const useRouter = () => ({ push: () => undefined, replace: () => undefined });
export const usePathname = () => '/content/blog/taxonomy';
export const useSearchParams = () => new URLSearchParams('tab=tags');
