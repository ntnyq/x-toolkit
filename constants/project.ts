import pkg from '../package.json' with { type: 'json' }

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
