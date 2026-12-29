import pkg from '../package.json' with { type: 'json' }

/**
 * Public storefront for non-renewing digital purchases.
 */
export const PATREON_SHOP_URL = 'https://www.patreon.com/cw/ntnyq/shop'

/**
 * Tier comparison before starting a recurring membership.
 */
export const PATREON_MEMBERSHIP_URL = 'https://www.patreon.com/3050367/join'

/**
 * Public website base without a trailing slash for localized routes and assets.
 */
export const SITE_URL = pkg.homepage.replace(/\/$/, '')

/**
 * HTTPS repository page derived from the npm Git URL.
 */
export const REPOSITORY_URL = pkg.repository.url
  .replace(/^git\+/, '')
  .replace(/\.git$/, '')
