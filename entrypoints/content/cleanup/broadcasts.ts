/**
 * @param row - Independent home unit without a post.
 * @returns Whether a live recommendation has no inline media or replay controls.
 */
export function isLiveRecommendation(row: Element) {
  return (
    !!row.querySelector(
      '[data-testid="liveBroadcast"],[data-testid="broadcastCard"],a[href^="/i/broadcasts/"],[data-href^="/i/broadcasts/"]',
    )
    && !row.querySelector(
      'article,input,nav,[data-testid="trend"],[data-testid="news_sidebar"]',
    )
    && !row.querySelector(
      'video,[data-testid="videoPlayer"],[data-testid="broadcastReplay"],[role="dialog"],[data-testid="tweetText"]',
    )
  )
}

/**
 * @returns Live modules with a dedicated container or a localized standalone heading.
 */
export function getLiveModules() {
  const modules = new Set<Element>()
  const side = document.querySelector('main [data-testid="sidebarColumn"]')

  if (side) {
    // A broadcast link alone can belong to a news story or a related post.
    for (const module of side.querySelectorAll(
      '[data-testid="liveOnX"],[data-testid="LiveBroadcasts"]',
    )) {
      if (!module.closest('article,[role="dialog"]')) {
        modules.add(module)
      }
    }

    for (const heading of side.querySelectorAll('h2')) {
      const module =
        heading.closest('aside,section') ?? heading.parentElement?.parentElement

      if (
        module
        && module !== side
        && side.contains(module)
        && module.querySelectorAll('h2').length === 1
        && !module.closest('article,[role="dialog"]')
        && !module.querySelector(
          'input,article,nav,[data-testid="trend"],[data-testid="news_sidebar"]',
        )
        && /^(?:Live on X|X 上的直播|正在直播|X 上正在直播|X でライブ放送中|X에서 생방송 중)$/i.test(
          heading.textContent.trim(),
        )
      ) {
        modules.add(module)
      }
    }
  }

  return modules
}
