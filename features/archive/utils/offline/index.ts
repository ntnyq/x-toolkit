import style from './offline.css?raw'
import themeStyle from '~/assets/theme.css?raw'
import { i18n } from '#i18n'
import logo from '~/assets/images/toolkit.svg?raw'
import { ARCHIVE_MEDIA_FORMATS } from '~/schemas/archive/model'
import type {
  ArchiveMediaRecord,
  ArchiveTask,
  StoredArchivePost,
} from '~/schemas/archive/model'

/**
 * Escapes post content for insertion into the offline HTML document.
 *
 * @param value - Plain text to encode as HTML.
 */
const escape = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')

/**
 * Resolves an archive file from the task's manifest directory.
 *
 * @param path - Saved path starting with the shared X-Toolkit directory.
 * @returns A relative URL with each path component encoded separately.
 */
function relativePath(path: string) {
  return `../../../${path.split('/').slice(1).map(encodeURIComponent).join('/')}`
}

/**
 * Renders a card with a saved image or video and expandable post details.
 *
 * @param post - Eligible post with optional archived text.
 * @param items - Media belonging to this post, including unsaved entries.
 * @returns A filterable article for the standalone archive index.
 */
export function buildOfflinePostHtml(
  post: StoredArchivePost,
  items: ArchiveMediaRecord[],
) {
  const date = post.createdAt?.slice(0, 10) ?? ''
  const text = post.text?.trim()
  const caption = escape(text?.slice(0, 100) || post.id)
  const links = items
    .map(item =>
      item.file
        ? `<a href="${relativePath(item.file.path)}">${escape(item.file.path)}</a>`
        : `<div>${i18n.t(`archive.${item.format}`)} · ${i18n.t(`archive.${item.status}`)}</div>`,
    )
    .join('')
  const file =
    items.find(item => item.file && !item.file.path.endsWith('.mp4'))?.file
    ?? items.find(item => item.file)?.file
  const path = file && relativePath(file.path)
  const preview = path
    ? path.endsWith('.mp4')
      ? `<video src="${path}" controls preload="none"></video>`
      : `<a href="${path}"><img src="${path}" loading="lazy" alt="${i18n.t('archive.preview')}"></a>`
    : `<span class="placeholder">${i18n.t(items.length ? 'archive.notSaved' : 'archive.posts')}</span>`

  return `<article data-date="${date}" data-type="${items.map(item => item.format).join(' ')}">
 <figure>${preview}</figure>
 <details><summary><span dir="auto">${caption}</span></summary>
 ${text ? `<p dir="auto">${escape(text)}</p>` : ''}<small>#${post.id}</small>${links}</details>
 <footer><time>${date}</time><span>${i18n.t(`archive.${post.kind}`)}</span></footer></article>`
}

/**
 * Inlines the extension theme and logo so the archive works without a server.
 *
 * @param task - Archive snapshot supplying the profile, coverage and media counts.
 * @returns Document prefix ending at the opening tag of the card grid.
 */
export function buildOfflineHeaderHtml(task: ArchiveTask) {
  const { profile, checkpoint: cp, counts } = task
  const title = i18n.t('archive.offline')

  return `<!doctype html><html lang="${i18n.t('extension.language')}"><head>
 <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src file:; media-src file:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
 <title>@${profile.author} · ${title}</title><style>${themeStyle}
${style}</style></head><body>
 <header>${logo}<strong>X Toolkit</strong><span>${title}</span><button id="theme" aria-label="${i18n.t('archive.dark')}" data-light="${i18n.t('archive.light')}" data-dark="${i18n.t('archive.dark')}">
 <svg viewBox="0 0 24 24" aria-hidden="true"><path class="moon" d="M21 13A9 9 0 0 1 11 3a9 9 0 1 0 10 10Z"/><g class="sun"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/></g></svg></button></header>
 <section><div><h1>@${profile.author}</h1><span class="coverage">${cp.earliest?.slice(0, 10) ?? ''} – ${cp.latest?.slice(0, 10) ?? ''}</span></div>
 <div class="counts"><span>${i18n.t('archive.posts')} <b>${cp.selected}</b></span><span>${i18n.t('archive.localFiles')} <b>${counts.saved + counts.skipped}</b></span></div></section>
 <form><div class="dates"><input type="date" aria-label="${i18n.t('archive.from')}"> – <input type="date" aria-label="${i18n.t('archive.to')}"></div>
 <div role="radiogroup" aria-label="${i18n.t('archive.formats')}">
 <label><input type="radio" name="format" value="" checked>${i18n.t('archive.allFormats')}</label>
 ${ARCHIVE_MEDIA_FORMATS.map(key => `<label><input type="radio" name="format" value="${key}">${i18n.t(`archive.${key}`)}</label>`).join('')}</div>
 <button type="reset">${i18n.t('archive.clear')}</button></form>
 <dialog aria-label="${i18n.t('archive.preview')}"><button aria-label="${i18n.t('archive.close')}">×</button><img alt="${i18n.t('archive.preview')}"><p></p></dialog>
 <p id="empty" hidden>${i18n.t('archive.empty')}</p><main>`
}

/**
 * Inline controls for local previews, filtering and theme switching without a network connection.
 */
export const offlineFooter = `</main><script>
const dialog=document.querySelector('dialog')
dialog.querySelector('button').onclick=()=>dialog.close()
document.querySelector('main').onclick=event=>{
 const link=event.target.closest('figure a')
 if(!link)return
 event.preventDefault()
 dialog.querySelector('img').src=link.href
 const article=link.closest('article')
 dialog.querySelector('p').textContent=(article.querySelector('p')||article.querySelector('summary')).textContent
 dialog.showModal()
}
const form=document.querySelector('form')
function filter(){
 const [from,to]=form.elements
 const kind=form.elements.namedItem('format')
 let count=0
 for(const el of document.querySelectorAll('article')){
  const date=el.dataset.date
  el.hidden=Boolean(from.value&&date<from.value||to.value&&(!date||date>to.value)||kind.value&&!el.dataset.type.split(' ').includes(kind.value))
  if(!el.hidden) count++
 }
 document.getElementById('empty').hidden=count>0
}
form.oninput=filter
// The reset event fires before the browser restores the default radio and dates.
form.onreset=()=>setTimeout(filter,0)
filter()
const theme=document.getElementById('theme')
let dark=matchMedia('(prefers-color-scheme:dark)').matches
function update(){
 document.documentElement.dataset.xtkTheme=dark?'dark':'light'
 theme.ariaLabel=theme.title=dark?theme.dataset.light:theme.dataset.dark
}
theme.onclick=()=>{dark=!dark;update()}
update()
</script></body></html>`
