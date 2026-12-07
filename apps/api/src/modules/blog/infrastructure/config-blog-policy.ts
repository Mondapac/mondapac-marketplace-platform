import type { MarketContext } from '@mondapac/shared-kernel';
import type { MarketLocales } from '../../../platform/languages/market-locales';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { ContentFilter } from '../../../platform/content-filter/content-filter';
import type { BlogMarketPolicy, BlogPolicy } from '../application/ports/blog-policy';

/** {@link BlogPolicy} over the Market config: `blog` plus the Market's own basics; the languages come
 * from the languages snapshot when one is given (ADR-0057), the blocked words from the content
 * filter's live list when it is given (unified blocked words, phase 2). */
export class ConfigBlogPolicy implements BlogPolicy {
  constructor(
    private readonly markets: MarketRegistry,
    private readonly locales?: MarketLocales,
    private readonly contentFilter?: Pick<ContentFilter, 'termsOf'>,
  ) {}

  of(market: MarketContext): BlogMarketPolicy | null {
    const config = this.markets.get(market.marketId);
    const blog = config.blog;
    if (blog === undefined) return null;
    return {
      timeZone: config.timezone,
      currencyCode: config.defaultCurrency,
      defaultLocale: config.defaultLocale,
      supportedLocales: this.locales?.writable(market) ?? config.supportedLocales,
      publishedLocales: this.locales?.published(market) ?? config.supportedLocales,
      sellerPostsPerMonth: blog.sellerPostsPerMonth,
      pageSize: blog.pageSize,
      defaultAuthorDisplay: blog.defaultAuthorDisplay,
      healthTerms: blog.healthTerms,
      blockedTerms: this.contentFilter?.termsOf(market) ?? config.contentFilter?.blockedTerms ?? [],
      selfApprovalWithStepUp: blog.selfApprovalWithStepUp,
    };
  }
}
