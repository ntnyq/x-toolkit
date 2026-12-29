{
  const EDITORS =
    '[data-composer] [data-compose-post-id] textarea[aria-autocomplete="list"],[contenteditable="true"][data-testid^="tweetTextarea_"],[data-testid^="tweetTextarea_"] [contenteditable="true"]'
  const ATTACHMENTS =
    '[data-testid="attachments"],[data-testid="removeMedia"],[data-testid="mediaPreview"],img[src^="blob:"],video[src^="blob:"]'
  const host = document.createElement('div')

  host.id = 'xtk-m0'
  const root = host.attachShadow({ mode: 'open' })

  root.innerHTML = `
    <style>
      :host {all:initial; position:fixed; z-index:2147483647; bottom:16px; right:12px; color:#162535; font:14px/1.5 system-ui,sans-serif}
      details {background:white; border:1px solid #c8d4de; border-radius:16px; box-shadow:0 6px 30px #001a3326;overflow:auto;max-height:80vh}
      summary {cursor:pointer;font-weight:700;padding:10px 15px;color:#075e99}
      main {width:min(294px,calc(100vw - 60px));padding:0 14px 14px;display:grid;gap:10px}
      div {display:flex;gap:6px;flex-wrap:wrap}
      button {font:inherit;color:inherit;background:#f0f5fa;border:0;border-radius:8px;padding:7px 10px;cursor:pointer}
      button:hover {background:#dae9f6}
      button[aria-pressed="true"] {background:#cde8ff;color:#064775;box-shadow:inset 0 0 0 2px #0665ab}
      #add {background:#0665ab;color:white;flex:1}
      button:disabled {opacity:.5;cursor:default}
      output {background:#edf7ff;padding:8px;border-radius:8px}
      small {color:#4b6074;font-size:12px}
      textarea {font:12px/1.5 ui-monospace,monospace;resize:vertical;border:1px solid #c8d4de;border-radius:8px;padding:6px}
    </style>
    <details open>
      <summary>M0 · 图片附件测试 v0.1.4</summary>
      <main>
        <small>先点击空白发帖或回复框。添加样图可能上传到 X。请手动移除，勿发布。</small>
        <output role="status">等待选择编辑器</output>
        <div role="group" aria-label="样图格式">
          <button value="png" aria-pressed="true">PNG</button>
          <button value="jpeg" aria-pressed="false">JPEG</button>
          <button value="webp" aria-pressed="false">WebP</button>
          <button id="add" disabled>添加样图</button>
        </div>
        <div><button id="save">下载对照图</button><button id="reset">重新选择</button></div>
        <small>观察 X 的预览和报错，移除后记录结果。</small>
        <div><button id="ok">预览并移除成功</button><button id="fail">失败或误投</button></div>
        <textarea readonly rows="4" aria-label="本页记录" placeholder="仅保留本页测试记录"></textarea>
        <button id="copy">复制记录</button>
      </main>
    </details>`
  document.documentElement.append(host)
  const get = selector => root.querySelector(selector)
  const log = get('textarea')
  const status = get('output')
  const add = get('#add')
  let target
  let busy = false
  let attempt = 0

  function record(message) {
    status.textContent = message
    log.value += `${message}\n`
    log.scrollTop = log.scrollHeight
  }

  function findTarget(editor) {
    if (!editor?.isConnected || !editor.getClientRects().length) {
      return
    }

    const dialog = editor.closest('[role="dialog"]')

    if (!dialog && document.querySelector('[role="dialog"]')) {
      return
    }

    const row = editor.closest('[data-compose-post-id]')

    for (
      let box = editor.parentElement;
      box && box !== document.body;
      box = box.parentElement
    ) {
      if (box.querySelectorAll(EDITORS).length !== 1) {
        return
      }

      const inputs = box.querySelectorAll('input[type="file"]')

      if (inputs.length) {
        const input = inputs[0]

        if (
          inputs.length !== 1
          || input.disabled
          || !input.accept.includes('image/')
          || input.closest('[role="dialog"]') !== dialog
        ) {
          return
        }

        const scope = row?.contains(box) ? row : box

        if (input.files.length || scope.querySelector(ATTACHMENTS)) {
          return
        }

        return {
          editor,
          input,
          scope,
          path: location.pathname,
        }
      }

      if (box.matches('[data-composer]') || box === dialog) {
        break
      }
    }
  }

  let watching

  function trackPreview(selected) {
    let seen = false
    const update = () => {
      const { scope, editor } = selected

      if (
        !editor.isConnected
        || !scope.contains(editor)
        || selected.path !== location.pathname
      ) {
        reset()

        return
      }

      const attached = !!scope.querySelector(ATTACHMENTS)

      if (attached === seen) {
        return
      }

      seen = attached

      if (attached) {
        status.textContent = '已检测到附件，移除后可继续添加'
      } else {
        const next = findTarget(editor)

        reset()

        if (!next || next.scope !== scope) {
          status.textContent = '目标已变化，请重新选择'

          return
        }

        target = next
        add.disabled = false
        record('附件已移除，可继续添加')
      }

      if (
        document.activeElement === document.body
        || document.activeElement === editor.closest('[role="dialog"]')
      ) {
        editor.focus({ preventScroll: true })
      }
    }

    watching = new MutationObserver(update)
    watching.observe(selected.scope, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['src', 'disabled'],
    })
    update()
  }

  function reset() {
    watching?.disconnect()
    watching = undefined
    target = undefined
    add.disabled = true
  }

  function selectEditor(event) {
    if (!event.isTrusted || busy || event.target === host) {
      return
    }

    const editor = event.target.closest?.(EDITORS)

    if (
      watching
      && (editor === target.editor
        || (!editor
          && (target.scope.contains(event.target)
            || event.target === target.editor.closest('[role="dialog"]'))))
    ) {
      return
    }

    if (!editor) {
      if (target) {
        reset()
        status.textContent = '请重新点击目标编辑器'
      }

      return
    }

    const next = findTarget(editor)

    if (target?.editor === editor && next?.input === target.input) {
      return
    }

    reset()

    if (!next) {
      const scope =
        editor.closest('[data-composer],[role="dialog"]') || document

      record(
        `已阻止 · 范围内编辑器 ${scope.querySelectorAll(EDITORS).length}，文件框 ${scope.querySelectorAll('input[type="file"]').length}，附件标记 ${scope.querySelectorAll(ATTACHMENTS).length}`,
      )

      return
    }

    target = next
    add.disabled = false
    const editors = [...document.querySelectorAll(EDITORS)]
    const mode = editor.closest('[role="dialog"]')
      ? '弹窗'
      : location.pathname.includes('/status/')
        ? '详情页'
        : '页面'

    record(
      `${mode} · 编辑器 ${editors.indexOf(editor) + 1}/${editors.length} · ${
        editor.tagName
      }`,
    )
  }

  async function createSample(format) {
    const canvas = document.createElement('canvas')

    canvas.width = canvas.height = 256
    const ctx = canvas.getContext('2d')

    ctx.fillStyle = { png: '#5084bc', jpeg: '#509070', webp: '#985898' }[format]
    ctx.fillRect(0, 0, 256, 256)
    const type = `image/${format}`
    const blob = await new Promise(resolve => canvas.toBlob(resolve, type))

    if (blob?.type !== type) {
      throw new Error('encoding')
    }

    return new File([blob], `m0.${format}`, { type })
  }

  async function run(event) {
    if (!event.isTrusted || busy) {
      return
    }

    const selected = target
    const format = get('button[aria-pressed="true"]').value
    const download = event.currentTarget === get('#save')

    if (!download && !selected) {
      return
    }

    busy = true
    reset()

    try {
      const file = await createSample(format)

      if (download) {
        const link = document.createElement('a')

        link.href = URL.createObjectURL(file)
        link.download = file.name
        link.click()
        setTimeout(() => URL.revokeObjectURL(link.href), 30000)
        record(`对照图 ${file.name} · 请用 X 原生按钮选择文件`)

        return
      }

      const current = findTarget(selected.editor)

      if (
        !current
        || current.input !== selected.input
        || current.scope !== selected.scope
        || current.path !== selected.path
      ) {
        record('目标已变化，请重新选择')

        return
      }

      const transfer = new DataTransfer()

      transfer.items.add(file)
      current.input.files = transfer.files

      if (current.input.files[0]?.name !== file.name) {
        throw new Error('assignment')
      }

      attempt++

      target = current

      for (const name of ['input', 'change']) {
        current.input.dispatchEvent(new Event(name, { bubbles: true }))
      }

      record(
        `#${attempt} ${file.name} ${file.size} B · 已派发事件，请检查 X 预览`,
      )
      trackPreview(current)
    } catch {
      reset()
      record('操作异常，请先检查附件，避免重复添加')
    } finally {
      busy = false
    }
  }

  document.addEventListener('focusin', selectEditor, true)
  document.addEventListener('pointerdown', selectEditor, true)
  const formats = root.querySelectorAll('button[aria-pressed]')

  for (const button of formats) {
    button.addEventListener('click', () => {
      for (const option of formats) {
        option.setAttribute('aria-pressed', String(option === button))
      }
    })
  }

  get('[role="group"]').addEventListener('mousedown', event => {
    if (event.button === 0) {
      event.preventDefault()
    }
  })
  add.addEventListener('click', run)
  get('#save').addEventListener('click', run)
  get('#reset').addEventListener('click', () => {
    reset()
    status.textContent = '请点击目标编辑器'
  })
  get('#ok').addEventListener('click', () => record('手动确认：预览和移除成功'))
  get('#fail').addEventListener('click', () => record('手动确认：失败或误投'))
  get('#copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(`M0 v0.1.4\n${log.value}`)
      status.textContent = '已复制本页记录'
    } catch {
      log.select()
      status.textContent = '请按 ⌘C 或 Ctrl+C 复制'
    }
  })
}
