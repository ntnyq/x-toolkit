import { parseHTML } from 'linkedom'
import { expect, test, vi } from 'vitest'
import { effectScope } from 'vue'
import {
  buildCleanupStyles,
  createInterfaceCleanup,
} from '~/entrypoints/content/cleanup'
import { getAdEvidence } from '~/entrypoints/content/cleanup/promoted'
import { readAdTimeline } from '~/features/ad-stats/utils/signals'
import {
  readCleanupPreferences,
  useCleanupPreferences,
} from '~/features/preferences/composables/useCleanupPreferences'
import {
  CLEANUP_GROUPS,
  RECOMMENDED_RULES,
} from '~/features/preferences/constants/cleanup'
import { CLEANUP_FIELDS } from '~/features/preferences/constants/cleanupFields'
import { createContentScriptContext } from '../helpers/contentScript'

const storage = vi.hoisted(() => ({
  local: {
    get: vi.fn(async () => ({
      'cleanup.sidebar': true,
    })),
    set: vi.fn(),
    remove: vi.fn(),
  },
  onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
}))

vi.mock('#imports', () => ({
  browser: { storage },
}))

const defaults = readCleanupPreferences({})
const flags = { ...defaults, enabled: true, ads: true }
const marker = 'data-x-toolkit-hidden'

function setup(content: string) {
  const { document } = parseHTML(
    `<html><head></head><body><main><div data-testid="primaryColumn"><section>${content}</section></div></main></body></html>`,
  )

  vi.stubGlobal('document', document)
  vi.stubGlobal('location', new URL('https://x.com/home'))

  return document
}

function cell(body: string) {
  return `<div data-testid="cellInnerDiv">${body}</div>`
}

function tweet(label = '', body = '', tracked = true) {
  const post = `<article data-testid="tweet"><div><div data-testid="User-Name"><span>Ad</span></div>${label}<button data-testid="caret"></button></div>${body}</article>`

  return tracked ? `<div data-testid="placementTracking">${post}</div>` : post
}

test('cleanup starts disabled, keeps concurrent tab changes and resets only its own keys', async () => {
  expect(Object.values(defaults).some(Boolean)).toBe(false)
  expect(readCleanupPreferences({ 'cleanup.enabled': 'true' }).enabled).toBe(
    false,
  )
  const scope = effectScope()
  const settings = scope.run(useCleanupPreferences)!
  const changed = storage.onChanged.addListener.mock.calls[0]![0]

  changed(
    {
      'cleanup.sidebar': { newValue: false },
      'cleanup.footer': { newValue: true },
    },
    'local',
  )
  await Promise.resolve()
  expect(settings.preferences.value).toMatchObject({
    sidebar: false,
    footer: true,
  })
  await settings.save(['enabled', true])
  expect(storage.local.set).toHaveBeenCalledWith({ 'cleanup.enabled': true })
  await settings.save()
  expect(storage.local.remove).toHaveBeenCalledWith([
    ...Object.keys(defaults).map(key => `cleanup.${key}`),
    'cleanup.reviewUntil',
    'cleanup.observeAds',
  ])
  changed({ 'cleanup.footer': {} }, 'local')
  expect(settings.preferences.value).toEqual(defaults)
  expect(settings.isPaused.value).toBe(false)
  changed({ 'cleanup.enabled': { newValue: false } }, 'local')
  expect(settings.isPaused.value).toBe(true)
  changed({ 'cleanup.enabled': {} }, 'local')
  expect(settings.isPaused.value).toBe(false)
  scope.stop()
  expect(storage.onChanged.removeListener).toHaveBeenCalledWith(changed)
})

test('sidebar overrides modules without losing selections or affecting navigation', () => {
  const selected = { ...defaults, enabled: true, navGrok: true, trends: true }

  expect(
    buildCleanupStyles({ ...selected, sidebar: true }, true),
  ).not.toContain('trend')
  expect(buildCleanupStyles(selected, true)).toContain('trend')
  expect(buildCleanupStyles(selected, false)).not.toContain('sidebarColumn')
  expect(buildCleanupStyles(selected, false)).toContain('/i/grok')
  expect(buildCleanupStyles({ ...selected, enabled: false }, true)).toBe('')
})

test('author, body, tracking, quotes, mixed rows and embedded posts do not qualify as ads', () => {
  const label = '<span>Ad</span>'
  const ad = tweet(label)

  for (const html of [
    tweet(),
    tweet(label, '', false),
    tweet('', '<div data-testid="tweetText"><span>广告</span></div>'),
    tweet(
      '',
      '<div data-testid="quoteTweet"><span data-testid="ad">Ad</span></div>',
    ),
    tweet(
      '',
      '<div data-testid="placementTracking"><video></video></div>',
      false,
    ),
    ad + tweet(),
    `<div role="dialog">${ad}</div>`,
    `<div data-slot="embedded-tweet-frame">${ad}</div>`,
  ]) {
    const doc = setup(cell(html))

    expect(
      getAdEvidence(doc.querySelector('[data-testid="cellInnerDiv"]')!),
    ).toBe(false)
  }
})

test('delayed ad disclosure removes only the marked row from scans and recycling restores it', () => {
  const doc = setup(cell(tweet()) + cell(tweet()))
  const cleanup = createInterfaceCleanup()
  const articles = [...doc.querySelectorAll('article')]
  const scan = () => cleanup.scan(articles, flags)

  expect(scan()).toHaveLength(2)
  const label = doc.createElement('span')

  label.textContent = '广告'
  articles[0]!.firstElementChild!.append(label)
  expect(scan()).toEqual([articles[1]])
  expect(doc.querySelectorAll(`[${marker}]`)).toHaveLength(1)
  label.remove()
  expect(scan()).toHaveLength(2)
  label.dataset['testid'] = 'promotedIndicator'
  articles[0]!.firstElementChild!.append(label)
  expect(scan()).toHaveLength(1)
  vi.stubGlobal('location', new URL('https://x.com/person/status/1'))
  expect(scan()).toHaveLength(2)
  vi.stubGlobal('location', new URL('https://x.com/home'))
  expect(scan()).toHaveLength(1)
  cleanup.scan(articles, defaults)
  expect(doc.querySelector(`[${marker}],style`)).toBeNull()
  scan()
  cleanup.clear()
  expect(doc.querySelector(`[${marker}],style`)).toBeNull()
})

test('redesigned home list requires disclosure link and menu for the same post', () => {
  const doc = setup(
    `<div id="urt:home"><ul><li><div data-href="/sample/status/1" role="link"><article><div><div class="group-has-[[data-ad-disclosure]]/post:hidden"><a href="/sample">Ad</a></div><button data-slot="xds-menu-trigger" aria-haspopup="menu"><svg><use href="#icon-more-dots-hor"></use></svg></button></div></article></div></li></ul></div>`,
  )
  const cleanup = createInterfaceCleanup()
  const articles = [...doc.querySelectorAll('article')]

  expect(cleanup.scan(articles, flags)).toHaveLength(0)
  doc.querySelector('a')!.parentElement!.removeAttribute('class')
  expect(cleanup.scan(articles, flags)).toHaveLength(0)
  doc.querySelector('a')!.setAttribute('href', '/another')
  expect(cleanup.scan(articles, flags)).toHaveLength(1)
})

test('indexed home rows match direct disclosures and count remounted posts once per extension', () => {
  const row = `<li data-index="5"><div role="article" data-href="/sample/status/123"><article><div><a href="/sample">Ad</a><button data-slot="xds-menu-trigger" aria-haspopup="menu"><svg><use href="#icon-more-dots-hor"></use></svg></button></div></article></div></li>`
  const doc = setup(
    `<div role="tablist"><button role="tab" data-pinned-timeline="for-you" aria-selected="true"></button><button role="tab" data-pinned-timeline="following"></button><button role="tab">List</button></div><ul>${row}</ul>`,
  )

  delete doc.querySelector<HTMLElement>('[data-testid="primaryColumn"]')!
    .dataset['testid']
  const reports = [vi.fn(), vi.fn()]
  const cleanups = reports.map(report =>
    createInterfaceCleanup(undefined, report),
  )
  const scan = () => {
    for (const cleanup of cleanups) {
      cleanup.scan([...doc.querySelectorAll('article')], flags)
    }

    return doc.querySelector('li')!.hasAttribute(marker)
  }

  expect(scan()).toBe(true)
  expect(doc.querySelector('style')!.textContent).toContain(
    'height:1px!important',
  )
  doc.querySelector('ul')!.innerHTML = ''
  cleanups.forEach(cleanup => cleanup.scan([], flags))
  doc.querySelector('ul')!.innerHTML = row
  expect(scan()).toBe(true)

  for (const report of reports) {
    expect(report.mock.calls).toEqual([[['home:link']]])
  }

  doc.querySelector('a')!.setAttribute('href', '/other')
  expect(scan()).toBe(false)
  const tabs = doc.querySelectorAll('button[role="tab"]')

  tabs[0]!.removeAttribute('aria-selected')
  tabs[1]!.setAttribute('aria-selected', 'true')
  const timeline = readAdTimeline('/HomeLatestTimeline', {})!

  timeline.items = [{ id: '123', source: 'promotion' }]

  for (const cleanup of cleanups) {
    cleanup.index.record(timeline, flags, false)
  }

  expect(scan()).toBe(true)
  tabs[1]!.removeAttribute('aria-selected')
  tabs[2]!.setAttribute('aria-selected', 'true')
  doc.querySelector('a')!.setAttribute('href', '/sample')
  expect(scan()).toBe(false)
})

test('home attachment ads count once per instance across late API signals and remounts', () => {
  const row =
    '<li data-index="1"><div role="article" data-href="/sample/status/456"><article><div id="post-attachments"><div><a href="https://shop.example.com/game?twclid=sample" target="_blank"><div>Ad from example.com</div></a></div></div></article></div></li>'
  const doc = setup(`<ul>${row}</ul>`)
  const list = doc.querySelector('ul')!
  const reports = [vi.fn(), vi.fn()]
  const instances = reports.map(report =>
    createInterfaceCleanup(undefined, report),
  )
  const timeline = readAdTimeline('/HomeTimeline', {})!

  timeline.items = [{ id: '456', source: 'promotedMetadata' }]

  for (const instance of instances) {
    expect(
      instance.scan([...doc.querySelectorAll('article')], flags),
    ).toHaveLength(0)
    instance.index.record(timeline, flags, false)
    instance.index.record(timeline, flags, false)
  }

  list.innerHTML = ''
  instances.forEach(instance => instance.scan([], flags))
  list.innerHTML = row

  for (const instance of instances) {
    expect(
      instance.scan([...doc.querySelectorAll('article')], flags),
    ).toHaveLength(0)
  }

  for (const report of reports) {
    expect(report.mock.calls.flatMap(([events]) => events)).toEqual([
      'home:link',
      'responses',
      'unparsed',
      'promotedMetadata',
      'responses',
      'unparsed',
      'matched',
    ])
  }

  for (const ordinary of [
    row.replace('post-attachments', 'post-text'),
    row.replace('twclid', 'ref'),
    row.replace('shop.example.com', 'notexample.com'),
    row.replace('Ad from', 'News from'),
    row.replace(
      'id="post-attachments"',
      'data-testid="quoteTweet" id="post-attachments"',
    ),
    row.replace('https://shop.example.com', 'https://['),
  ]) {
    list.innerHTML = ordinary
    expect(getAdEvidence(list.querySelector('li')!)).toBe(false)
  }
})

test('home recommendation headings and user cells remain independent of posts and ads', () => {
  const user = '<div data-testid="UserCell"></div>'
  const doc = setup(
    cell('<h2>Who to follow</h2>')
      + cell(user)
      + cell(tweet('', user))
      + cell(tweet('<span>Ad</span>')),
  )
  const cleanup = createInterfaceCleanup()
  const articles = [...doc.querySelectorAll('article')]

  expect(
    cleanup.scan(articles, { ...flags, ads: false, recommendations: true }),
  ).toHaveLength(2)
  expect(doc.querySelectorAll(`[${marker}]`)).toHaveLength(2)
  expect(cleanup.scan(articles, flags)).toHaveLength(1)
  expect(doc.querySelectorAll(`[${marker}]`)).toHaveLength(1)
})

test('custom home tabs, dialogs and sidebars stay outside the ad scan', () => {
  const ad = cell(tweet('<span>Ad</span>'))
  const doc = setup(
    `<div role="tablist"><div role="tab" aria-selected="true">Tech</div></div>${ad}<div role="dialog">${ad}</div>`,
  )
  const cleanup = createInterfaceCleanup()
  const articles = [...doc.querySelectorAll('article')]

  expect(cleanup.scan(articles, flags)).toHaveLength(2)
  doc.querySelector('[role="tab"]')!.textContent = 'Following'
  expect(cleanup.scan(articles, flags)).toHaveLength(1)
  doc
    .querySelector('main')!
    .insertAdjacentHTML(
      'beforeend',
      `<div data-testid="sidebarColumn">${ad}</div>`,
    )
  const all = [...doc.querySelectorAll('article')]

  expect(cleanup.scan(all, { ...flags, sidebar: true })).toHaveLength(1)
  expect(cleanup.scan(all, flags)).toHaveLength(2)
})

test('selected controls spare search, related people, downloads and independent Grok entries', () => {
  const doc = setup(
    `<article data-testid="tweet"><div role="group"><div><div><button aria-label="Grok actions"></button></div></div><a href="/user/status/1/analytics"></a><button id="download"></button></div></article>`,
  )

  doc
    .querySelector('main')!
    .insertAdjacentHTML(
      'afterbegin',
      `<div data-testid="sidebarColumn"><input><div><div data-testid="news_sidebar"></div></div><div><section><div data-testid="trend"></div></section></div><div><div><aside><a href="/i/connect_people?user_id=1"></a></aside></div></div><aside id="related"></aside><div><nav><a href="https://x.com/tos"></a></nav></div></div>`,
    )
  doc.body.insertAdjacentHTML(
    'afterbegin',
    '<header><nav><a href="/i/grok"></a></nav></header>',
  )
  const css = buildCleanupStyles(
    {
      ...defaults,
      enabled: true,
      postGrok: true,
      news: true,
      trends: true,
      suggestions: true,
      footer: true,
    },
    true,
  )
  const selector = css.split('{')[0]!

  for (const key of [
    '[data-testid="trend"]',
    '[data-testid="news_sidebar"]',
    'aside a',
    'nav a[href$="/tos"]',
    'button[aria-label]',
  ]) {
    expect(doc.querySelector(key)?.closest(selector)).toBeTruthy()
  }

  for (const key of [
    'input',
    '#related',
    '#download',
    'a[href$="/analytics"]',
    'header a',
  ]) {
    expect(doc.querySelector(key)?.closest(selector)).toBeNull()
  }
})

test('home tabs use structure in other languages and ignore pinned lists', () => {
  const doc = setup(
    `<div role="tablist"><a role="tab" aria-selected="true">Para ti</a><a role="tab">Siguiendo</a><a role="tab" href="/i/lists/1">Following</a></div>${cell(
      tweet('<span>Ad</span>'),
    )}`,
  )
  const cleanup = createInterfaceCleanup()
  const articles = [...doc.querySelectorAll('article')]

  expect(cleanup.scan(articles, flags)).toHaveLength(0)
  doc.querySelector('a')!.removeAttribute('aria-selected')
  doc.querySelector('a[href]')!.setAttribute('aria-selected', 'true')
  expect(cleanup.scan(articles, flags)).toHaveLength(1)
})

test('hidden autoplay pauses while picture in picture continues', () => {
  const doc = setup(
    cell(tweet('<span>Ad</span>', '<video></video><video></video>')),
  )
  const [auto, pip] = [...doc.querySelectorAll('video')]

  for (const video of [auto, pip]) {
    Object.assign(video!, { paused: false, pause: vi.fn(), src: 'video.mp4' })
  }

  Object.defineProperty(doc, 'pictureInPictureElement', { value: pip })
  createInterfaceCleanup().scan([...doc.querySelectorAll('article')], flags)
  expect(auto!.pause).toHaveBeenCalledOnce()
  expect(pip!.pause).not.toHaveBeenCalled()
})

test('standalone live cards and sidebar modules spare posts, replays and players', () => {
  const card = '<a href="/i/broadcasts/123"></a>'
  const doc = setup(
    cell(card)
      + cell(tweet('', card))
      + cell(`${card}<video></video>`)
      + cell(`${card}<div data-testid="broadcastReplay"></div>`),
  )

  doc
    .querySelector('main')!
    .insertAdjacentHTML(
      'beforeend',
      '<div data-testid="sidebarColumn"><div><div><h2>Live on X</h2></div></div><aside>Other</aside></div>',
    )
  const cleanup = createInterfaceCleanup()
  const articles = [...doc.querySelectorAll('article')]

  expect(cleanup.scan(articles, { ...flags, liveCards: true })).toEqual(
    articles,
  )
  expect(doc.querySelectorAll(`[${marker}]`)).toHaveLength(1)
  cleanup.scan(articles, { ...flags, sidebarLive: true })
  expect(doc.querySelectorAll(`[${marker}]`)).toHaveLength(1)
  expect(doc.querySelector('h2')!.closest(`[${marker}]`)).toBeTruthy()
  vi.stubGlobal('location', new URL('https://x.com/i/broadcasts/123'))
  cleanup.scan(articles, { ...flags, liveCards: true, sidebarLive: true })
  expect(doc.querySelector(`[${marker}]`)).toBeNull()
})

test('Space, profile and badge switches target independent controls', () => {
  const doc =
    setup(`<div data-testid="SpaceDock" id="homeSpaces"></div><article><div data-testid="card.wrapper" id="spaceCards"><a href="/i/spaces/1"></a></div><div data-testid="tweetText"><a href="/i/spaces/1">text</a></div></article>
<div data-testid="UserAvatar-Container-a"><img><span id="spaceRings" data-testid="SpaceRing"></span></div>
<button data-testid="123-subscribe" id="subscribeButton"></button><button data-testid="123-follow"></button>
<div role="tablist"><a role="tab" href="/a/superfollows" id="subscriberTab"></a><a role="tab" href="/a/media"></a></div>
<div data-testid="User-Name"><span id="affiliations" data-testid="affiliateBadge"></span><svg id="blueChecks" data-testid="icon-verified" style="color: rgb(29, 155, 240)"></svg><svg id="officialChecks" data-testid="icon-verified" data-verified-type="Government"></svg><svg data-testid="icon-verified"></svg></div>`)

  for (const node of doc.querySelectorAll('[id]')) {
    const selector = buildCleanupStyles(
      { ...defaults, enabled: true, [node.id]: true },
      true,
      true,
      true,
    ).split('{')[0]!

    expect([...doc.querySelectorAll(selector)].map(el => el.id)).toEqual([
      node.id,
    ])
  }
})

test('explicit playback survives hiding until the source changes', () => {
  const doc = setup(cell(tweet('<span>Ad</span>', '<video></video>')))
  const video = doc.querySelector('video')!

  Object.assign(video, { paused: true, pause: vi.fn(), src: 'manual.mp4' })
  vi.stubGlobal('window', doc.defaultView)
  vi.stubGlobal('Element', doc.defaultView!.Element)
  vi.stubGlobal('HTMLVideoElement', video.constructor)
  const { ctx, invalidate } = createContentScriptContext()
  const register = vi.spyOn(ctx, 'addEventListener')
  const cleanup = createInterfaceCleanup(ctx)
  const click = register.mock.calls.find(
    call => call[1] === 'click',
  )![2] as EventListener

  click({ target: video, isTrusted: true } as unknown as Event)
  Object.assign(video, { paused: false })
  const articles = [...doc.querySelectorAll('article')]

  cleanup.scan(articles, flags)
  expect(video.pause).not.toHaveBeenCalled()
  video.src = 'next.mp4'
  cleanup.scan(articles, flags)
  expect(video.pause).toHaveBeenCalledOnce()
  invalidate()
})

test('each available cleanup rule belongs to one editor', () => {
  const rules = CLEANUP_GROUPS.flatMap(group => [...group.keys])

  expect(rules.sort()).toEqual(
    CLEANUP_FIELDS.filter(key => key !== 'enabled').sort(),
  )
})

test('quick cleanup activates the preset in one write without changing unrelated choices', async () => {
  const scope = effectScope()
  const settings = scope.run(useCleanupPreferences)!

  storage.local.set.mockClear()
  await settings.saveRules(RECOMMENDED_RULES, true, true)
  expect(storage.local.set).toHaveBeenCalledExactlyOnceWith(
    Object.fromEntries(
      ['enabled', ...RECOMMENDED_RULES].map(key => [`cleanup.${key}`, true]),
    ),
  )
  expect(RECOMMENDED_RULES).toHaveLength(15)
  expect(RECOMMENDED_RULES).toEqual(
    expect.arrayContaining(['navCreatorStudio', 'navBusiness', 'navAds']),
  )

  for (const rule of [
    'ads',
    'searchReplyAds',
    'promotedSuggestions',
    'blueChecks',
    'sidebar',
    'subscribeButton',
    'views',
  ]) {
    expect(RECOMMENDED_RULES).not.toContain(rule)
  }

  await settings.saveRules(['blueChecks', 'officialChecks'], false)
  expect(storage.local.set).toHaveBeenLastCalledWith({
    'cleanup.blueChecks': false,
    'cleanup.officialChecks': false,
  })
  scope.stop()
})

test('mixed sidebar and Space containers keep search, ordinary links and posts', () => {
  const doc = setup(
    '<div role="region"><a href="/i/spaces/1"></a><article></article></div>',
  )

  doc
    .querySelector('main')!
    .insertAdjacentHTML(
      'beforeend',
      '<div data-testid="sidebarColumn"><div><input><div data-testid="news_sidebar"></div></div><section><h2>Other</h2><a href="/i/broadcasts/1"></a></section><aside><h2>Live on X</h2></aside></div>',
    )
  const cleanup = createInterfaceCleanup()
  const options = { ...flags, homeSpaces: true, sidebarLive: true, news: true }
  const selector = buildCleanupStyles(options, true, true).split('{')[0]!

  cleanup.scan([...doc.querySelectorAll('article')], options)
  expect(doc.querySelector('input')!.closest(selector)).toBeNull()
  expect(doc.querySelector('article')!.closest(selector)).toBeNull()
  expect(
    doc.querySelector('section a[href^="/i/broadcasts/"]')!.closest(selector),
  ).toBeNull()
  expect(doc.querySelector('aside')!.hasAttribute(marker)).toBe(true)
  expect(
    doc.querySelector('[data-testid="news_sidebar"]')!.matches(selector),
  ).toBe(true)
})

test('recommendation controls in dialogs, media rows and embeds do not hide the row', () => {
  const user = '<div data-testid="UserCell"></div>'
  const doc = setup(
    cell(`<div role="dialog">${user}</div>`)
      + cell(`<video></video>${user}`)
      + cell(`<div data-slot="embedded-tweet-frame">${user}</div>`),
  )

  createInterfaceCleanup().scan([], { ...flags, recommendations: true })
  expect(doc.querySelector(`[${marker}]`)).toBeNull()
})

test('explicit badge types take precedence over conflicting color fallbacks', () => {
  const doc = setup(
    '<div data-testid="User-Name"><svg data-testid="icon-verified" data-verified-type="Government" fill="#1d9bf0"></svg><svg data-testid="icon-verified" data-verified-type="Blue" fill="#829aab"></svg></div>',
  )

  for (const key of ['blueChecks', 'officialChecks']) {
    const selector = buildCleanupStyles({ ...flags, [key]: true }, true).split(
      '{',
    )[0]!

    expect(
      [...doc.querySelectorAll<SVGElement>(selector)].map(
        el => el.dataset['verifiedType'],
      ),
    ).toEqual([key === 'blueChecks' ? 'Blue' : 'Government'])
  }
})

test('playback ignores unrelated markers and rechecks hidden videos leaving picture in picture', () => {
  const doc = setup(cell(tweet('<span>Ad</span>', '<video></video>')))
  const video = doc.querySelector('video')!

  Object.assign(video, { paused: false, pause: vi.fn(), src: 'auto.mp4' })
  vi.stubGlobal('window', doc.defaultView)
  vi.stubGlobal('HTMLVideoElement', video.constructor)
  const { ctx, invalidate } = createContentScriptContext()
  const register = vi.spyOn(ctx, 'addEventListener')
  const cleanup = createInterfaceCleanup(ctx)
  const fire = (name: string) =>
    (register.mock.calls.find(call => call[1] === name)![2] as EventListener)({
      target: video,
    } as unknown as Event)
  const row = doc.querySelector('[data-testid="cellInnerDiv"]')!

  row.setAttribute(marker, '')
  fire('play')
  expect(video.pause).not.toHaveBeenCalled()
  Object.defineProperty(doc, 'pictureInPictureElement', {
    value: video,
    configurable: true,
  })
  cleanup.scan([...doc.querySelectorAll('article')], flags)
  expect(video.pause).not.toHaveBeenCalled()
  Object.defineProperty(doc, 'pictureInPictureElement', { value: null })
  fire('leavepictureinpicture')
  expect(video.pause).toHaveBeenCalledOnce()
  cleanup.clear()
  fire('play')
  expect(video.pause).toHaveBeenCalledOnce()
  invalidate()
})

test('navigation switches match individual links, including icon-only and portaled variants', () => {
  const document = setup(`
    <header><nav>
      <a href="/home"></a><button>More</button>
      <a id="navExplore" href="/explore"></a>
      <a id="navNotifications" href="/notifications"></a>
      <a id="navFollow" href="/i/connect_people"></a>
      <a id="navChat" href="/i/chat"></a>
      <a id="navCalls" href="/i/calls"></a>
      <a id="navHistory" href="/i/history"></a>
      <a id="navArticles" href="/i/articles"></a>
      <a id="navProfile" data-testid="AppTabBar_Profile_Link" href="/example"></a>
      <a id="navCommunities" href="/example/communities"></a>
    </nav><a id="navPost" href="/compose/post"></a></header>
    <div role="menu">
      <a href="/settings/account">Settings and privacy</a>
      <a id="navLists" href="/example/lists"></a>
      <a id="navCommunitiesMenu" href="/i/communities"></a>
      <a id="navCreatorStudio" href="/i/creator-studio"></a>
      <a id="navBusiness" href="/i/business"></a>
      <a id="navAds" href="https://ads.x.com/"></a>
      <a id="navSpace" href="/i/spaces/start"></a>
    </div>
    <article><a href="/explore"></a><a href="/compose/post"></a></article>
    <div role="menu"><a href="/example/lists"></a></div>
  `)

  for (const { id } of document.querySelectorAll(
    '[id^="nav"]:not([id$="Menu"])',
  )) {
    const css = buildCleanupStyles(
      { ...defaults, enabled: true, [id]: true },
      false,
    )
    const matches = document.querySelectorAll(css.split('{')[0]!)

    expect(Array.from(matches, item => item.id)).toEqual(
      id === 'navCommunities' ? [id, 'navCommunitiesMenu'] : [id],
    )
  }
})

test('button-only More items follow late mounts, individual changes and pause', () => {
  const document = setup('<div role="menu"><button>Ads</button></div>')
  const cleanup = createInterfaceCleanup()
  const selected = { ...defaults, enabled: true, navAds: true, navSpace: true }

  cleanup.scan([], selected)
  const menu = document.createElement('div')

  menu.setAttribute('role', 'menu')
  menu.innerHTML =
    '<button role="menuitem">Ads</button><button>Create your Space</button><button>Business</button><button>Settings and privacy</button>'
  document.body.append(menu)
  const hidden = () =>
    Array.from(
      document.querySelectorAll(`[${marker}]`),
      item => item.textContent,
    )

  cleanup.scan([], selected)
  expect(hidden()).toEqual(['Ads', 'Create your Space'])
  cleanup.scan([], { ...selected, navSpace: false })
  expect(hidden()).toEqual(['Ads'])
  cleanup.scan([], defaults)
  expect(hidden()).toEqual([])
  cleanup.scan([], selected)
  expect(hidden()).toEqual(['Ads', 'Create your Space'])
  cleanup.clear()
  expect(hidden()).toEqual([])
})

test('standalone navigation and localized menu buttons leave unrelated actions intact', () => {
  const document = setup(`
    <nav><a href="/home">Home</a><button>Calls</button><button>More</button></nav>
    <article><button>Calls</button></article>
    <div data-slot="xds-menu-content">
      <button>创作者工作室</button><button>商业服务</button><button>设置与隐私</button>
    </div>
    <div role="menu"><button>商业服务</button></div>
  `)
  const cleanup = createInterfaceCleanup()

  cleanup.scan([], {
    ...defaults,
    enabled: true,
    navCalls: true,
    navBusiness: true,
  })
  expect(
    Array.from(
      document.querySelectorAll(`[${marker}]`),
      item => item.textContent,
    ),
  ).toEqual(['Calls', '商业服务'])
  cleanup.clear()
})

test('promotion switches are independent and require explicit boolean preferences', () => {
  expect(
    readCleanupPreferences({
      'cleanup.ads': true,
      'cleanup.searchReplyAds': 'true',
    }),
  ).toMatchObject({
    ads: true,
    searchReplyAds: false,
    promotedSuggestions: false,
  })
})

test('search and reply filtering preserves the focal post and unrelated pages', () => {
  const ad = tweet('<span>Ad</span>')
  const withTime = (id: string) =>
    cell(
      ad.replace(
        '<span>Ad</span>',
        () => `<a href="/person/status/${id}"><time></time></a>`,
      ),
    )
  const doc = setup(withTime('1') + withTime('2') + cell(ad))
  const cleanup = createInterfaceCleanup()
  const posts = [...doc.querySelectorAll('article')]
  const selected = { ...defaults, enabled: true, searchReplyAds: true }
  const scan = () => cleanup.scan(posts, selected)

  expect(scan()).toEqual(posts)
  vi.stubGlobal('location', new URL('https://x.com/search?q=test'))
  expect(cleanup.scan(posts, flags)).toEqual(posts)
  expect(scan()).toHaveLength(0)
  vi.stubGlobal('location', new URL('https://x.com/person/status/1'))
  expect(scan()).toEqual([posts[0], posts[2]])
  vi.stubGlobal('location', new URL('https://x.com/messages'))
  expect(scan()).toEqual(posts)
})

test('promoted suggestions leave ordinary names, adjacent items and quoted profiles visible', () => {
  const ad = '<span data-testid="promotedIndicator">Ad</span>'
  const account = `<div data-testid="UserCell">${ad}</div>`
  const doc = setup(
    `<div data-testid="trend">Ad</div><div data-testid="trend">${ad}</div>${account}<article>${account}</article><div role="dialog">${account}</div><div data-testid="whoToFollowSspAd"></div>`,
  )
  const cleanup = createInterfaceCleanup()
  const scan = () =>
    cleanup.scan([], { ...defaults, enabled: true, promotedSuggestions: true })

  scan()
  expect(
    [...doc.querySelectorAll<HTMLElement>(`[${marker}]`)].map(
      item => item.dataset['testid'],
    ),
  ).toEqual(['trend', 'UserCell', 'whoToFollowSspAd'])
  doc.querySelector('[data-testid="trend"] span')!.remove()
  scan()
  expect(doc.querySelectorAll(`[${marker}]`)).toHaveLength(2)
  cleanup.scan([], defaults)
  expect(doc.querySelector(`[${marker}]`)).toBeNull()
})

test('review outlines only ads, preserves other filters and deduplicates recycled status IDs', () => {
  const ad = cell(
    tweet('<span>Ad</span>').replace(
      'Ad</span>',
      'Ad</span><a href="/sample/status/1"><time></time></a>',
    ),
  )
  const doc = setup(ad + cell('<div data-testid="UserCell"></div>'))
  const report = vi.fn()
  const cleanup = createInterfaceCleanup(undefined, report)
  const scan = (review = false) =>
    cleanup.scan(
      [...doc.querySelectorAll('article')],
      { ...flags, recommendations: true },
      review,
    )

  expect(scan()).toHaveLength(0)
  scan()
  expect(report.mock.calls).toEqual([[['home:header']]])
  expect(scan(true)).toHaveLength(1)
  expect(
    doc.querySelector('[data-x-toolkit-ad-review="home:header"]'),
  ).toBeTruthy()
  expect(doc.querySelectorAll(`[${marker}]`)).toHaveLength(1)
  doc.querySelector('section')!.innerHTML = ad
  scan()
  expect(report).toHaveBeenCalledOnce()
  doc.querySelector('a')!.setAttribute('href', '/sample/status/2')
  scan(true)
  expect(report).toHaveBeenCalledOnce()
  scan()
  expect(report).toHaveBeenCalledTimes(2)
  scan(true)
  cleanup.clear()
  expect(doc.querySelector('[data-x-toolkit-ad-review]')).toBeNull()
})

test('a delayed storage read cannot restart the review timer after teardown', async () => {
  vi.useFakeTimers()
  const scope = effectScope()

  try {
    const values = {
      'cleanup.sidebar': true,
      'cleanup.reviewUntil': Date.now() + 300000,
    }

    storage.local.get.mockResolvedValueOnce(values)
    const settings = scope.run(useCleanupPreferences)!

    scope.stop()
    await Promise.resolve()
    const changed = storage.onChanged.addListener.mock.calls.at(-1)![0]

    changed(
      { 'cleanup.reviewUntil': { newValue: values['cleanup.reviewUntil'] } },
      'local',
    )
    expect(settings.reviewUntil.value).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.useRealTimers()
  }
})

test('a shared review deadline expires even when the settings page closes', async () => {
  vi.useFakeTimers()
  const scope = effectScope()

  try {
    const settings = scope.run(useCleanupPreferences)!

    await Promise.resolve()
    const changed = storage.onChanged.addListener.mock.lastCall![0]
    const deadline = Date.now() + 300000

    changed({ 'cleanup.reviewUntil': { newValue: deadline } }, 'local')
    expect(settings.reviewUntil.value).toBe(deadline)
    vi.advanceTimersByTime(300000)
    expect(settings.reviewUntil.value).toBe(0)
  } finally {
    scope.stop()
    vi.useRealTimers()
  }
})

test('API evidence follows outer post IDs, respects review and restores organic placements', () => {
  const post = (id: string, label = '') =>
    cell(
      tweet(label).replace(
        '<span>Ad</span>',
        () => `<a href="/author/status/${id}"><time></time></a>`,
      ),
    )
  const doc = setup(post('1') + post('2') + post('3', '<span>Ad</span>'))
  const report = vi.fn()
  const cleanup = createInterfaceCleanup(undefined, report)
  const scan = (review = false) =>
    cleanup.scan([...doc.querySelectorAll('article')], flags, review)
  const timeline = readAdTimeline('/HomeTimeline', {})!

  timeline.parsed = true
  timeline.items = ['1', '3', '4'].map(id => ({
    id,
    source: 'promotion',
  }))
  cleanup.index.record(timeline, defaults, false)
  expect(report).not.toHaveBeenCalled()
  cleanup.index.record(timeline, flags, true)
  scan(true)
  expect(report).not.toHaveBeenCalled()
  expect(doc.querySelectorAll('[data-x-toolkit-ad-review]')).toHaveLength(2)
  cleanup.index.record(timeline, flags, false)
  expect(scan()).toHaveLength(1)
  scan()
  expect(report.mock.calls[0]?.[1]).toEqual(timeline.structure)
  expect(report.mock.calls.flatMap(call => call[0])).toEqual([
    'responses',
    'promotion',
    'promotion',
    'promotion',
    'matched',
    'matched',
    'home:api',
    'home:both',
  ])
  cleanup.index.resetCounts()
  report.mockClear()
  scan()
  expect(report).not.toHaveBeenCalled()
  cleanup.index.record(
    { ...timeline, items: [{ id: '1', source: null }] },
    flags,
    false,
  )
  expect(scan()).toHaveLength(2)
  expect(cleanup.index.match('following', '3', false)).toBe(false)
  location.pathname = '/search'
  expect(cleanup.index.match('home', '3', false)).toBe(false)
  cleanup.clear()
})

test('observation leaves ads visible and deduplicates separately from hiding', () => {
  const doc = setup(cell(tweet('<span>Ad</span>')))
  const report = vi.fn()
  const cleanup = createInterfaceCleanup(undefined, report)
  const scan = (observing: boolean) =>
    cleanup.scan([...doc.querySelectorAll('article')], flags, false, observing)

  expect(scan(true)).toHaveLength(1)
  scan(true)
  expect(report.mock.calls.flat(2)).toEqual(['observed', 'observedDom'])
  expect(doc.querySelector('[data-x-toolkit-ad-review]')).toBeNull()
  expect(scan(false)).toHaveLength(0)
  expect(scan(true)).toHaveLength(1)
  expect(report.mock.calls.flat(2)).toEqual([
    'observed',
    'observedDom',
    'home:header',
  ])
  cleanup.clear()
})
