// 常驻网页：选中文字后在旁边显示“转化”，点一下原地替换。词库和引擎在第一次点击时才载入。
;(() => {
  // 直接打开的 .svg、.xml 没法放按钮
  if (!(document.documentElement instanceof HTMLElement)) return
  // 更新插件后会补注入一次，先停掉上一份
  globalThis.StarTextStop?.()
  delete globalThis.StarText
  const stopper = new AbortController()
  const { signal } = stopper
  const stop = () => { stopper.abort(); hide() }
  globalThis.StarTextStop = stop

  const INPUT_TYPES = new Set(['text', 'search', 'url', 'tel'])
  const GAP = 8
  const SHOW_DELAY = 120
  const TIP_TIME = 2500
  // 再长会卡住网页，算完时浏览器也不让写剪贴板了
  const MAX_LENGTH = 50000

  const tick = (ms = 0) => new Promise(done => setTimeout(done, ms))

  // ---------- 设置 ----------

  // 引擎没载入时拿不到默认规则，rules 为 null 表示用默认的
  let settings = { enabled: true, rules: null }
  function useSettings(saved) {
    settings = {
      enabled: typeof saved?.enabled === 'boolean' ? saved.enabled : true,
      rules: Array.isArray(saved?.rules) ? saved.rules : null,
    }
    dismissed = null
    if (allowed()) refresh()
    else hide()
  }
  const allowed = () => settings.enabled && settings.rules?.length !== 0

  // ---------- 可编辑的文字：两种写法，同一套接口 ----------
  // text() 全部文字；select(start, end)；steps 上次写入在浏览器撤销记录里占几步；
  // write(at, blocks) 从 at 起把每块的 from 换成 to，返回 false 表示什么都没写；rollback(before) 返回有没有恢复成 before；
  // edges(start, end) 选区首尾两个字的位置；room 还能放多少字

  const blocksText = (blocks, key) => blocks.map(b => b[key]).join('')

  // 编辑器会把空格换成不换行空格，比较时当成一样的
  const flat = text => text.replace(/\u00a0/g, ' ')
  /** 焦点在它里面，这时 execCommand 才会写到它身上 */
  const holds = el => {
    const { active } = deepActive()
    return el.isConnected && !!active && (el.contains(active) || (active.isContentEditable && active.contains(el)))
  }

  let own = false // 正在由插件写入，这时的 input 事件不是用户的
  let touched = false // 转化期间用户又动了内容
  let stepping = false // 正在分步写入，先不让用户插手
  function command(name, value) {
    own = true
    try { return document.execCommand(name, false, value) } finally { own = false }
  }

  /** input 和 textarea */
  function plainField(el) {
    const select = (start, end) => {
      el.focus({ preventScroll: true })
      el.setSelectionRange(start, end)
    }
    return {
      el,
      text: () => el.value,
      limit: el.maxLength >= 0 ? el.maxLength : Infinity,
      select,
      steps: 1,
      async write(at, blocks) {
        select(at, at + blocksText(blocks, 'from').length)
        if (!holds(el)) return false
        // execCommand 会触发浏览器自己的 input 事件，框架能感知，也能用 Ctrl+Z 撤销
        command('insertText', blocksText(blocks, 'to'))
      },
      async rollback(before) {
        if (el.value !== before) {
          select(0, el.value.length)
          if (holds(el)) command('insertText', before)
          await tick()
        }
        return el.value === before
      },
      edges: (start, end) => mirrorEdges(el, start, end),
    }
  }

  /** contenteditable。只在一个个文字节点里替换，粗体、链接、段落都不动 */
  function richField(el) {
    // 把所有文字节点连成一串，不同段落之间补一个换行，免得两段的字被当成一个词
    const read = () => {
      const pieces = []
      const blockOf = new Map()
      const block = node => {
        if (node === el || !node) return el
        if (!blockOf.has(node)) blockOf.set(node, /^(inline|contents)/.test(getComputedStyle(node).display) ? block(node.parentElement) : node)
        return blockOf.get(node)
      }
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, node =>
        skipped(node) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT)
      let text = '', last = null, broken = false
      // 嵌着的不可编辑小块（@某人、图片说明）、表单控件和看不见的字不碰，它两边的字也不连成一个词
      const skipped = node => {
        if (node.nodeType !== 1) return false
        const skip = !node.isContentEditable || /^(SCRIPT|STYLE|TEXTAREA|SELECT)$/.test(node.tagName) || getComputedStyle(node).display === 'none'
        broken ||= skip
        return skip
      }
      for (let node; (node = walker.nextNode());) {
        if (node.nodeType === 1) { broken ||= node.tagName === 'BR'; continue }
        if (!node.data) continue
        const home = block(node.parentElement)
        if (last && (broken || home !== last)) text += '\n'
        pieces.push({ node, at: text.length })
        text += node.data
        last = home
        broken = false
      }
      return { text, pieces }
    }
    const place = (pieces, offset, atEnd) => {
      const piece = pieces.findLast(p => (atEnd ? p.at < offset : p.at <= offset)) ?? pieces[0]
      return piece && [piece.node, Math.min(Math.max(offset - piece.at, 0), piece.node.length)]
    }
    const range = (start, end, { pieces } = read()) => {
      const a = place(pieces, start, false), b = place(pieces, end, true)
      if (!a) return null
      const r = document.createRange()
      r.setStart(...a)
      r.setEnd(...b)
      return r
    }
    const select = (start, end) => {
      if (!el.contains(deepActive().active)) el.focus({ preventScroll: true })
      const r = range(start, end)
      if (r) selectionOf(el.getRootNode()).setBaseAndExtent(r.startContainer, r.startOffset, r.endContainer, r.endOffset)
    }
    let steps = 0
    /** 改一处。返回 true 表示编辑器自己接手了，null 表示焦点不在、没有写 */
    const put = (start, end, to) => {
      select(start, end)
      if (!holds(el)) return null
      const r = range(start, end)
      // execCommand 不触发 beforeinput，而 Slate、Lexical 这类编辑器只认它。先发一个，被接手了就不再动 DOM
      const event = new InputEvent('beforeinput', {
        inputType: to ? 'insertText' : 'deleteContentBackward', data: to || null, targetRanges: r ? [new StaticRange(r)] : [],
        bubbles: true, cancelable: true, composed: true,
      })
      const taken = !(deepActive().active ?? el).dispatchEvent(event)
      if (!taken) to ? command('insertText', to) : command('delete')
      return taken
    }
    return {
      el,
      text: () => read().text,
      limit: Infinity,
      select,
      /** 用户的选区在 text() 里的起止 */
      span(selected) {
        const { pieces } = read()
        let start = -1, end = -1
        for (const { node, at } of pieces) {
          if (!selected.intersectsNode(node)) continue
          const from = node === selected.startContainer ? selected.startOffset : 0
          const to = node === selected.endContainer ? selected.endOffset : node.length
          if (from >= to) continue
          if (start < 0) start = at + from
          end = at + to
        }
        return start < 0 ? null : [start, end]
      },
      get steps() { return steps },
      /** 原文里被格式切开的位置 */
      cuts: start => new Set(read().pieces.map(p => p.at - start)),
      async write(at, blocks) {
        steps = 0
        const { text, pieces } = read()
        // 从后往前改，前面的位置就不会变
        const edits = planEdits(pieces, at, blocks).reverse()
        if (!edits.length) return
        select(edits[0].start, edits[0].end)
        // 自己管数据的编辑器靠 selectionchange 得知选区，它是异步的
        await tick(20)
        if (touched || !holds(el) || read().text !== text) return false
        try {
          for (const { start, end, to } of edits) {
            // 普通编辑框一口气写完，不给别人插手的空隙；自己管数据的只能一步一步来
            if (stepping) {
              select(start, end)
              await tick(20)
              if (touched) return
            }
            const taken = put(start, end, to)
            if (taken === null) return
            if (!taken) { steps++; continue }
            if (!stepping && edits.length > 5) show(view.target, 'tip', '转化中')
            stepping = true
            await tick(20)
          }
        } finally { stepping = false }
      },
      async rollback(before) {
        for (; steps > 0 && flat(read().text) !== flat(before); steps--) command('undo')
        steps = 0
        // 网页用脚本动过 DOM 后撤销会失灵，剩下的差别逐行写回去
        const lines = before.split('\n')
        for (let i = lines.length - 1; i >= 0; i--) {
          const now = read().text.split('\n')
          if (now.length !== lines.length) break
          if (flat(now[i]) === flat(lines[i])) continue
          const a = [...now[i]], b = [...lines[i]]
          let head = 0, tail = 0
          // 至少换掉一个字：空的选区不知道该落在哪个节点
          while (head < a.length - 1 && head < b.length && a[head] === b[head]) head++
          while (tail < a.length - head - 1 && tail < b.length - head && a.at(-1 - tail) === b.at(-1 - tail)) tail++
          const start = now.slice(0, i).reduce((n, line) => n + line.length + 1, a.slice(0, head).join('').length)
          const old = a.slice(head, a.length - tail).join('')
          if (!old) break
          if (put(start, start + old.length, b.slice(head, b.length - tail).join(''))) await tick(20)
        }
        await tick()
        return flat(read().text) === flat(before)
      },
      edges(start, end) {
        const now = read()
        return charEdges(range(start, end, now))
      },
    }
  }

  /** 把整段的改动分到各个文字节点：[{start, end, to}]，按位置从前到后 */
  function planEdits(pieces, at, blocks) {
    const edits = []
    const pieceAt = offset => pieces.findLastIndex(p => p.at <= offset)
    const put = (start, from, to) => {
      const end = start + from.length
      const home = pieceAt(start)
      const last = edits.at(-1)
      const between = last ? kept(last.end, start) : ''
      // 同一个节点里的几处并成一次修改，撤销一次就能全部回来；不跨换行
      if (last?.home === home && !between.includes('\n')) {
        last.to += between + to
        last.end = end
      } else edits.push({ home, start, end, to })
    }
    const kept = (start, end) => source.slice(start - at, end - at)
    const source = blocksText(blocks, 'from')
    let offset = at
    for (const { from, to } of blocks) {
      if (from !== to) {
        const a = [...from], b = [...to]
        const lastPiece = pieceAt(offset + from.length - 1)
        if (pieceAt(offset) === lastPiece) put(offset, from, to)
        else {
          // 一个词被格式切开（垃<b>圾</b>）：字数相同就逐字对应，否则改后的字都放进第一个节点
          let i = offset
          a.forEach((c, k) => {
            put(i, c, a.length === b.length ? b[k] : k ? '' : to)
            i += c.length
          })
        }
      }
      offset += from.length
    }
    return edits
  }

  // ---------- 找到用户选中的东西 ----------

  let pointerRoot = null

  const selectionOf = root => root.getSelection?.() ?? document.getSelection()

  const shadowOf = el => { try { return el instanceof HTMLElement ? chrome.dom.openOrClosedShadowRoot(el) : null } catch { return null } }

  /** 真正有焦点的元素，一路钻进 shadow DOM */
  function deepActive() {
    let root = document, active = document.activeElement
    for (;;) {
      const inner = shadowOf(active)
      if (!inner?.activeElement) return { root, active }
      root = inner
      active = inner.activeElement
    }
  }

  // 刚改出来的可能全是表情（医院→🏥），也要认得
  const worth = text => /\p{Script=Han}/u.test(text) || (session && flat(text) === flat(session.out)) || (settings.rules?.includes('latin') && /[A-Za-z]{4}/.test(text.replace(LINKS, '')))
  // 选中英文时，只有勾了“字母”才有东西可改；网址和邮箱不改
  const LINKS = /[a-z][a-z0-9+.-]{1,15}:\/\/[!-~]+|www\.[!-~]+|[\w.+-]{1,64}@[\w-]{1,63}(?:\.[\w-]{1,63})+/gi

  /** 当前选区：{field, start, end, text} 能改；{text, range|el} 只能复制；没有就是 null */
  function currentTarget() {
    const { root, active } = deepActive()
    if (/^I?FRAME$/.test(active?.tagName)) return null
    if (active?.tagName === 'TEXTAREA' || active?.tagName === 'INPUT') {
      if (active.tagName === 'INPUT' && !INPUT_TYPES.has(active.type)) return null
      // 点了“显示密码”后类型会变成 text
      if (/password/.test(active.autocomplete)) return null
      const { selectionStart: start, selectionEnd: end } = active
      const text = active.value.slice(start, end)
      if (!worth(text)) return null
      const field = plainField(active)
      return { el: active, field, start, end, text, editable: !active.readOnly && !active.disabled, edges: () => field.edges(start, end) }
    }
    let selection = selectionOf(root)
    if (selection?.isCollapsed !== false && pointerRoot?.isConnected !== false && pointerRoot) selection = selectionOf(pointerRoot)
    if (!selection?.rangeCount || selection.isCollapsed) return null
    const range = selection.getRangeAt(0)
    const inside = range.commonAncestorContainer
    const el = inside.nodeType === 1 ? inside : inside.parentElement ?? inside.host ?? document.documentElement
    if (el.isContentEditable) {
      let host = el
      while (host.parentElement?.isContentEditable) host = host.parentElement
      if (host === document.documentElement) host = document.body
      const field = richField(host)
      const span = field.span(range)
      if (!span) return null
      const text = field.text().slice(...span)
      return worth(text) ? { el: host, field, start: span[0], end: span[1], text, editable: true, edges: () => field.edges(...span) } : null
    }
    const text = selection.toString()
    const fixed = range.cloneRange()
    return worth(text) ? { el, text, editable: false, edges: () => charEdges(fixed) } : null
  }

  // ---------- 位置 ----------

  /** 范围里第一个和最后一个看得见的字的方框。只量两个字，全选长网页也不慢 */
  function charEdges(range) {
    if (!range) return null
    const find = backward => {
      const scope = range.commonAncestorContainer
      if (scope.nodeType === 3) return boxIn(scope, range.startOffset, range.endOffset, backward)
      const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT)
      const [edge, offset] = backward ? [range.endContainer, range.endOffset] : [range.startContainer, range.startOffset]
      let node
      if (edge.nodeType === 3) { walker.currentNode = edge; node = edge }
      else {
        // 边界落在元素上时，从它指的那个子节点开始找
        const child = edge.childNodes[offset]
        if (child) walker.currentNode = child
        else { walker.currentNode = edge; while (walker.currentNode.lastChild) walker.currentNode = walker.currentNode.lastChild }
        node = walker.currentNode.nodeType === 3 && (!backward || !child) ? walker.currentNode : backward ? walker.previousNode() : walker.nextNode()
      }
      for (; node && range.intersectsNode(node); node = backward ? walker.previousNode() : walker.nextNode()) {
        const box = boxIn(node, node === range.startContainer ? range.startOffset : 0, node === range.endContainer ? range.endOffset : node.length, backward)
        if (box) return box
      }
      return null
    }
    const last = find(true)
    return last && { first: find(false) ?? last, last }
  }

  function boxIn(node, from, to, backward) {
    const one = document.createRange()
    const step = backward ? -1 : 1
    for (let i = backward ? to - 1 : from; i >= from && i < to; i += step) {
      if (/\s/.test(node.data[i])) continue
      one.setStart(node, i)
      one.setEnd(node, i + 1)
      const box = [...one.getClientRects()].at(-1)
      if (box?.height) return box
    }
    return null
  }

  /** 输入框里的字量不到位置，照着它的样式排一份看不见的，量那一份 */
  function mirrorEdges(el, start, end) {
    const box = el.getBoundingClientRect()
    const style = getComputedStyle(el)
    const copy = document.createElement('div')
    for (const name of style) copy.style.setProperty(name, style.getPropertyValue(name))
    const oneLine = el.tagName === 'INPUT'
    const side = name => parseFloat(style.getPropertyValue(name)) || 0
    const override = {
      position: 'fixed', left: '0', top: '0', right: 'auto', bottom: 'auto', margin: '0', display: 'block', visibility: 'hidden', transform: 'none', transition: 'none', animation: 'none',
      'box-sizing': 'border-box', height: 'auto', 'min-height': '0', 'max-height': 'none', 'min-width': '0', 'max-width': 'none', overflow: 'visible',
      // 有滚动条时，能排字的宽度会窄一些
      width: oneLine ? 'max-content' : `${el.clientWidth + side('border-left-width') + side('border-right-width')}px`,
      'white-space': oneLine ? 'pre' : style.whiteSpace,
    }
    for (const name in override) copy.style.setProperty(name, override[name], 'important')
    const chosen = document.createElement('span')
    chosen.textContent = el.value.slice(start, end)
    copy.append(el.value.slice(0, start), chosen, `${el.value.slice(end)}\u200b`)
    shell().root.append(copy)
    const base = copy.getBoundingClientRect()
    const rects = [...chosen.getClientRects()].filter(r => r.width)
    // 祖先有 zoom 或 scale 时，输入框和量的这一份大小不同。offsetWidth 取整有误差，差一点不算
    const zoomed = (rect, e) => { const k = rect.width / e.offsetWidth; return Math.abs(k - 1) < 0.01 ? 1 : k }
    const scale = zoomed(box, el), ratio = scale / zoomed(base, copy)
    copy.remove()
    if (!rects.length) return null
    const move = r => {
      const left = box.left + (r.left - base.left) * ratio - el.scrollLeft * scale
      if (oneLine) return new DOMRect(left, box.top, r.width * ratio, box.height)
      return new DOMRect(left, box.top + (r.top - base.top) * ratio - el.scrollTop * scale, r.width * ratio, r.height * ratio)
    }
    return { first: move(rects[0]), last: move(rects.at(-1)) }
  }

  /** 按画面上的层次往外走一层：组件里用 slot 装进来的内容，外面是 slot 所在的地方 */
  function parentOf(el) {
    const up = el.parentElement
    if (!up) return el.getRootNode().host ?? null
    const slots = shadowOf(up)?.querySelectorAll('slot') ?? []
    return [...slots].find(slot => slot.assignedElements().includes(el)) ?? up
  }

  /** 元素在屏幕上露出来的范围 */
  function visibleArea(el) {
    let left = 0, top = 0, right = innerWidth, bottom = innerHeight
    let base = null // 绝对定位的元素只受定位祖先裁剪，中间的跳过
    for (let e = el; e && e !== document.body && e !== document.documentElement; e = parentOf(e)) {
      if (base && e !== base) continue
      base = null
      const style = getComputedStyle(e)
      const r = e.getBoundingClientRect()
      if (r.width && (style.overflow !== 'visible' || /^(INPUT|TEXTAREA)$/.test(e.tagName))) {
        left = Math.max(left, r.left); top = Math.max(top, r.top); right = Math.min(right, r.right); bottom = Math.min(bottom, r.bottom)
      }
      if (style.position === 'fixed') break
      if (style.position === 'absolute' && !(base = e.offsetParent)) break
    }
    return { left, top, right, bottom }
  }

  /** 这块地方有没有网页自己的浮层（划线工具条、搜索建议） */
  function covered(x, y, width, height) {
    const { el } = view.target
    const { host } = shell()
    return [[0, 0], [1, 0], [0, 1], [1, 1], [0.5, 0.5]].some(([a, b]) => {
      let e = document.elementsFromPoint(x + 1 + a * (width - 2), y + 1 + b * (height - 2)).find(e => e !== host)
      for (; e && !e.contains(el); e = parentOf(e)) if (/fixed|absolute/.test(getComputedStyle(e).position)) return true
      return false
    })
  }

  /** choose：重新挑放在字的下面还是上面。跟随滚动时不挑，免得来回跳 */
  function position(choose = false) {
    if (!view) return
    const { host } = shell()
    const edges = view.target.edges()
    const area = visibleArea(view.target.el)
    // 分栏时末尾的字可能比开头的还高
    const top = edges && Math.max(Math.min(edges.first.top, edges.last.top), area.top)
    let bottom = edges && Math.min(Math.max(edges.first.bottom, edges.last.bottom), area.bottom)
    // 选中的字滚出去了，按钮也藏起来
    const seen = edges && top < bottom && area.left < area.right
    host.style.setProperty('visibility', seen ? 'visible' : 'hidden', 'important')
    if (!seen) return
    if (edges.last.bottom > area.top && edges.last.bottom < bottom) bottom = edges.last.bottom
    const { width, height } = host.getBoundingClientRect()
    const right = edges.last.bottom <= area.bottom + 1 ? Math.min(Math.max(edges.last.right, area.left), area.right) : area.right
    const x = Math.max(GAP, Math.min(right + GAP, innerWidth - width - GAP))
    const below = bottom + GAP, above = top - GAP - height
    const fits = y => y >= 0 && y + height <= innerHeight
    if (choose) view.above = fits(below) && fits(above) && covered(x, below, width, height) && !covered(x, above, width, height)
    let y = view.above && fits(above) ? above : below
    if (y + height > innerHeight) y = above
    y = Math.max(0, Math.min(y < 0 ? innerHeight - height - GAP : y, innerHeight - height))
    // 网页给 html 或弹窗设了 zoom 时，left、top 会再被放大一次
    const zoom = host.currentCSSZoom || 1
    host.style.setProperty('left', `${x / zoom}px`, 'important')
    host.style.setProperty('top', `${y / zoom}px`, 'important')
  }

  // ---------- 按钮 ----------

  let shellParts = null
  let view = null // 正在显示的：{target, kind}
  let tipTimer = 0
  let chooseTimer = 0
  let frame = 0
  let place = ''
  /** 按钮显示期间，字的位置变了就跟着挪；输入框没了就消失 */
  function follow() {
    if (!view) return
    const { el, field, edges } = view.target
    const box = field || !el.isConnected ? el.getBoundingClientRect() : edges()?.last
    if (!el.isConnected || (field && !box.width)) return busy ? void (frame = requestAnimationFrame(follow)) : hide()
    const now = box ? [box.left, box.top, box.width, box.height].join() : ''
    if (now !== place) { place = now; position() }
    frame = requestAnimationFrame(follow)
  }

  function shell() {
    if (!shellParts) {
      const host = document.createElement('st-bubble')
      host.popover = 'manual'
      host.contentEditable = 'false'
      host.style.cssText = 'all: initial !important; direction: ltr !important; position: fixed !important; inset: auto !important; margin: 0 !important; border: 0 !important; padding: 0 !important; background: none !important; overflow: visible !important; width: max-content !important; height: max-content !important; z-index: 2147483647 !important;'
      const root = host.attachShadow({ mode: 'open' })
      const style = document.createElement('style')
      style.textContent = globalThis.StarTextBubbleCSS
      const bubble = document.createElement('div')
      bubble.className = 'bubble'
      const say = document.createElement('span')
      say.className = 'say'
      say.setAttribute('role', 'status')
      root.append(style, bubble, say)
      shellParts = { host, root, bubble, say }
    }
    const { host } = shellParts
    if (!host.isConnected) document.documentElement.append(host)
    return shellParts
  }

  /** 按钮要放进模态框里面：框外的东西点不动，点了还会把框关掉 */
  function homeOf(el) {
    for (let e = el; e; e = parentOf(e)) if (e.matches('dialog[open], :popover-open, :fullscreen')) return e
    return document.documentElement
  }

  const LABELS = {
    ready: [['转化', convert]],
    copy: [['转化并复制', copyOut]],
    done: [['换一版', again], ['还原', restore]],
  }

  function show(target, kind, tip = '') {
    clearTimeout(tipTimer)
    view = { target, kind, tip }
    const { host, bubble, say } = shell()
    const home = homeOf(target.el)
    if (host.parentNode !== home) home.append(host)
    if (kind === 'tip') {
      const span = document.createElement('span')
      span.className = 'tip'
      span.textContent = tip
      bubble.replaceChildren(span)
    } else {
      bubble.replaceChildren(...LABELS[kind].map(([label, action]) => {
        const button = document.createElement('button')
        button.type = 'button'
        button.dataset.action = action.name
        button.append(label)
        return button
      }))
    }
    say.textContent = kind === 'tip' ? tip : kind === 'done' ? '已转化' : ''
    // 放进顶层，不会被网页的浮层盖住，也不受 overflow 影响。source 让 Tab 键能从输入框直接走到按钮
    if (!host.matches(':popover-open')) host.showPopover({ source: target.el instanceof HTMLElement ? target.el : undefined })
    position(true)
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(follow)
    // 网页自己的工具条常常晚一点才出来
    clearTimeout(chooseTimer)
    chooseTimer = setTimeout(position, 250, true)
  }

  function hide() {
    clearTimeout(tipTimer)
    clearTimeout(chooseTimer)
    cancelAnimationFrame(frame)
    view = null
    shellParts?.host.remove()
  }

  /** 提示 2.5 秒后消失；then 是之后要回到的状态 */
  function tip(target, text, then) {
    show(target, 'tip', text)
    tipTimer = setTimeout(() => {
      if (then) return then()
      hide()
      // 选区没变就别再冒出来
      dismissed = target
    }, TIP_TIME)
  }

  // ---------- 转化 ----------

  let busy = false
  let session = null // 刚转化过的一段：{field, start, source, cuts, segments, out, seed, seen}
  let dismissed = null // 用户按 Esc 关掉的选区，选区不变就不再出现

  let history = null // 每次写入占浏览器的几步撤销：{el, undo:[步数], redo:[步数]}

  async function engine() {
    if (!globalThis.StarText) {
      const answer = await chrome.runtime.sendMessage({ type: 'st-load' }).catch(() => null)
      if (!answer?.ok || !globalThis.StarText) return null
    }
    return globalThis.StarText
  }

  /** 被格式切开的词（垃<b>圾</b>），字数变了就还原不回原来的格式，这个词不改 */
  function fit(result, cuts) {
    if (!cuts?.size) return result
    let at = 0, changed = 0
    const segments = result.segments.map(s => {
      const start = at
      at += s.src.length
      if (!s.rule) return s
      // 节点开头补的空格会被浏览器并进前一个节点
      let bad = cuts.has(start) && s.out[0] === ' '
      if ([...s.src].length !== [...s.out].length) for (let i = start + 1; i < at; i++) bad ||= cuts.has(i)
      if (bad) return { src: s.src, out: s.src, rule: null }
      changed++
      return s
    })
    return { segments, text: blocksText(segments, 'out'), stats: { changed } }
  }

  /** 载入引擎并算出一版，尽量不和 seen 里的重复。没有结果时返回提示文字 */
  async function rewrite(source, seed, seen, cuts) {
    if (source.length > MAX_LENGTH) return '选得太长了，分几段来'
    const star = await engine()
    if (!star) return '没能载入，刷新网页再试'
    const known = star.RULES.map(r => r.id)
    const rules = (settings.rules ?? star.DEFAULTS.rules).filter(id => known.includes(id))
    if (!rules.length) return '到插件里打开一种才能改写'
    // 可换的写法少时，相邻的种子常常给出同一个结果，多试几个；都见过了就挑最久没出现的
    const current = seen.at(-1)
    let old = null
    const deadline = performance.now() + 80
    for (let i = 0; i < 1000; i++) {
      const raw = star.transform(source, { rules, seed: seed + i })
      const result = fit(raw, cuts)
      if (!raw.stats.changed) return '这段没有能改的字，到插件里多开几种试试'
      if (result.text === current) { if (performance.now() > deadline) break; continue }
      const age = seen.indexOf(result.text)
      if (age < 0) return { ...result, seed: seed + i }
      if (!old || age < old.age) old = { ...result, seed: seed + i, age }
      if (performance.now() > deadline) break
    }
    return old ?? (current === source ? '这段没有能改的字，到插件里多开几种试试' : '没有别的写法了')
  }

  /** 两版都从同一段原文来：按原文的公共边界切开，得到“这一版→那一版”的各块 */
  function align(before, after) {
    const blocks = []
    let i = 0, j = 0, a = 0, b = 0, from = '', to = ''
    // 不改的一大段里也可能只有一部分在另一版被改，先切成单个字
    const x = split(before), y = split(after)
    while (i < x.length || j < y.length) {
      if (a <= b && i < x.length) { from += x[i].out; a += x[i++].src.length } else { to += y[j].out; b += y[j++].src.length }
      if (a === b) { blocks.push({ from, to }); from = to = '' }
    }
    return blocks
  }
  const split = segments => segments.flatMap(s => (s.rule ? [s] : [...s.src].map(c => ({ src: c, out: c }))))

  // 编辑器会自己加零宽字符、把空格换成不换行空格，这些不算没写对
  const essence = text => text.replace(/[\s\u200b\ufeff]+/g, '')

  /** 把 session 里的字换成新的一版并核对。成功返回 true */
  async function apply(target, start, before, segments) {
    const { field } = target
    const blocks = align(before, segments)
    const out = blocksText(blocks, 'to')
    const all = field.text()
    const old = blocksText(blocks, 'from')
    const over = all.length - old.length + out.length - field.limit
    if (over > 0) { tip(target, `超出 ${over} 个字，放不下`, session && (() => show(sessionTarget(), 'done'))); return false }
    const wanted = essence(all.slice(0, start) + out + all.slice(start + old.length))
    touched = false
    if (await field.write(start, blocks) === false) { session = null; hide(); return false }
    if (holds(field.el)) field.select(start, start + out.length)
    // 受控输入框可能过一会儿才把旧值写回来
    // 有的编辑器要过一会儿才重画
    let good = false
    for (let i = 0; i < 8 && !good && !touched; i++) { if (i) await tick(20); good = essence(field.text()) === wanted }
    if (good) { await tick(30); good = touched || essence(field.text()) === wanted }
    if (good && !touched) {
      if (field.steps) {
        if (history?.el !== field.el) history = { el: field.el, undo: [], redo: [] }
        history.undo.push(field.steps)
        history.redo = []
      }
      return true
    }
    const original = session?.source ?? old
    // 用户已经接着写了：内容归用户，不再动它
    if (touched) {
      session = null
      if (good) hide()
      else tip(target, copyText(original) ? '转化被打断，原文已复制' : '转化被打断')
      return false
    }
    if (!await field.rollback(all)) {
      session = null
      tip(target, copyText(original) ? '网页改动了内容，原文已复制' : '网页改动了内容')
      return false
    }
    // 选回原来那段，照提示粘贴正好替换它
    field.select(start, start + old.length)
    const copied = copyText(out)
    tip(target, copied ? '没能写进去，已复制，直接粘贴即可' : '没能写进去', session && (() => (intact() ? show(sessionTarget(), 'done') : hide())))
    return false
  }

  const sessionTarget = () => {
    const { field, start, out } = session
    const end = start + out.length
    return { el: field.el, field, start, end, text: out, editable: true, edges: () => field.edges(start, end) }
  }

  function finish(next) {
    session = next
    chosen = true
    session.field.select(next.start, next.start + next.out.length)
    show(sessionTarget(), 'done')
  }

  async function convert() {
    // 用键盘按的按钮：焦点在按钮上，选区以出现时的为准
    const target = (!shellParts.root.activeElement && currentTarget()) || view.target
    if (!target.editable) return copyOut()
    const { field, start, text } = target
    const cuts = field.cuts?.(start)
    const result = await rewrite(text, Math.floor(Math.random() * 2 ** 30), [text], cuts)
    if (typeof result === 'string') return tip(target, result)
    // 等引擎载入时内容可能变了，用户也可能去了别处
    const { active } = deepActive()
    const here = !active || active === document.body || holds(field.el) || shellParts.root.contains(active)
    if (!here || !field.el.isConnected || field.text().slice(start, target.end) !== text) return hide()
    session = null
    if (await apply(target, start, [{ src: text, out: text, rule: null }], result.segments)) {
      finish({ field, start, source: text, cuts, segments: result.segments, out: result.text, seed: result.seed, seen: [result.text] })
    }
  }

  /** 转化后网页自己又改了内容，就不能再按原来的位置写 */
  const intact = () => session && session.field.el.isConnected && flat(session.field.text().slice(session.start, session.start + session.out.length)) === flat(session.out)

  async function again() {
    if (!intact()) return tip(view.target, '文字变了，重新选一次')
    const { field, start, source, cuts, segments, seed, seen } = session
    const result = await rewrite(source, seed + 1, seen, cuts)
    if (typeof result === 'string') return tip(sessionTarget(), result, () => show(sessionTarget(), 'done'))
    if (await apply(sessionTarget(), start, segments, result.segments)) {
      finish({ field, start, source, cuts, segments: result.segments, out: result.text, seed: result.seed, seen: [...seen.filter(t => t !== result.text), result.text] })
    }
  }

  async function restore() {
    if (!intact()) return tip(view.target, '文字变了，重新选一次')
    const { field, start, source, segments } = session
    const target = sessionTarget()
    const plain = [...source].map(c => ({ src: c, out: c, rule: null }))
    if (!await apply(target, start, segments, plain)) return
    session = null
    field.select(start, start + source.length)
    const now = currentTarget()
    if (now) show(now, 'ready')
    else hide()
  }

  async function copyOut() {
    const { target } = view
    const result = await rewrite(target.text, Math.floor(Math.random() * 2 ** 30), [target.text])
    if (typeof result === 'string') return tip(target, result)
    tip(target, copyText(result.text) ? '已复制' : '没能复制，再点一次试试')
  }

  /** 不用 navigator.clipboard：它在 http 网页和跨域 iframe 里不可用 */
  function copyText(text) {
    let done = false
    const fill = event => {
      event.clipboardData.setData('text/plain', text)
      event.preventDefault()
      event.stopImmediatePropagation()
      done = true
    }
    addEventListener('copy', fill, { capture: true, once: true })
    document.execCommand('copy')
    removeEventListener('copy', fill, { capture: true })
    return done
  }

  // ---------- 事件 ----------

  let pressing = false
  let composing = false
  // 选区是用户自己选的。Tab 进格、点一下就全选、网页脚本选中的都不算；网页打开后才补注入时无从得知，当作是
  let chosen = document.readyState === 'complete'
  let clicks = 0
  let from = null
  let timer = 0

  const mine = event => shellParts && event.composedPath().includes(shellParts.host)
  const same = (a, b) => a && b && a.el === b.el && a.start === b.start && flat(a.text) === flat(b.text)
  const alive = () => {
    // 插件被更新或移除、或者又注入了一份之后，旧的这份就不能再动了
    if (chrome.runtime?.id && !signal.aborted) return true
    stop()
    return false
  }
  // 挂在 window 的捕获阶段，网页拦不住；触摸和滚动用 passive，不拖慢网页
  const on = (type, handler) => addEventListener(type, event => { if (alive()) handler(event) }, { capture: true, passive: /^(touch|scroll)/.test(type), signal })

  /** 事件是不是发生在 el 里。封闭的 shadow DOM 里只看得到外层 */
  function within(event, el) {
    const path = event.composedPath()
    while (el && !path.includes(el)) el = el.getRootNode().host
    return !!el
  }

  function refresh() {
    clearTimeout(timer)
    timer = setTimeout(() => {
      if (busy || pressing || composing || !alive() || !allowed()) return
      if (view && shellParts.root.activeElement) return
      // 提示自己到时间消失；期间点别处、打字、按 Esc 也会关掉
      if (view?.kind === 'tip') return
      if (!chosen) return hide()
      const target = currentTarget()
      if (!target) { dismissed = null; return hide() }
      if (same(target, dismissed)) return
      dismissed = null
      if (session && target.editable && same(target, sessionTarget())) return view ? undefined : show(sessionTarget(), 'done')
      const kind = target.editable ? 'ready' : 'copy'
      // 没变就别重画：按下和松开之间换掉按钮，这次点击就丢了
      if (view?.kind === kind && same(target, view.target)) { view.target = target; position() } else show(target, kind)
    }, SHOW_DELAY)
  }

  const ACTIONS = { convert, copyOut, again, restore }
  async function run(name) {
    if (busy) return
    busy = true
    try { await ACTIONS[name]() } catch (error) {
      if (alive()) { console.error('[白字]', error); hide() }
    } finally { busy = false }
  }

  // 分步写入时用户的操作会和它搅在一起，先拦下。输入法拦不住，记下来
  for (const type of ['keydown', 'beforeinput', 'paste', 'cut', 'drop', 'pointerdown', 'mousedown', 'click']) {
    on(type, event => {
      if (!event.isTrusted || mine(event)) return
      if (stepping && event.cancelable) { event.preventDefault(); event.stopImmediatePropagation() }
      else if (busy && type === 'beforeinput') touched = true
    })
  }

  // 按钮上的鼠标事件不让网页看见：网页常把“点了框外”当成关闭弹窗，也不能让输入框丢焦点
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'touchstart', 'touchend', 'click', 'dblclick', 'contextmenu']) {
    on(type, event => {
      if (mine(event)) {
        event.stopImmediatePropagation()
        event.preventDefault()
        // 网页脚本伪造的点击不算
        if (type === 'click' && event.isTrusted) {
          const button = event.composedPath().find(e => e.dataset?.action)
          if (button) run(button.dataset.action)
        }
        return
      }
      if (type === 'pointerdown' && event.button === 0) {
        pressing = true
        dismissed = null
        chosen = false
        from = event
        pointerRoot = event.composedPath()[0]?.getRootNode?.() ?? null
        if (pointerRoot === document) pointerRoot = null
        if (!busy) hide()
      } else if (type === 'mousedown') clicks = event.detail
      else if (type === 'pointerup') {
        pressing = false
        if (from && (clicks > 1 || event.shiftKey || event.pointerType === 'touch' || Math.hypot(event.clientX - from.clientX, event.clientY - from.clientY) > 3)) chosen = true
        refresh()
      } else if (type === 'contextmenu') chosen = true
    })
  }
  for (const type of ['pointercancel', 'dragend', 'drop']) on(type, () => { pressing = false; refresh() })
  for (const type of ['selectionchange', 'select', 'keyup', 'focusin', 'focusout']) on(type, refresh)
  on('selectionchange', () => { if (dismissed && !currentTarget()) dismissed = null })
  on('compositionstart', () => { composing = true; if (!busy) hide() })
  on('compositionend', () => { composing = false; refresh() })
  on('input', event => {
    if (own) return
    if (busy) { touched ||= event.isTrusted; return }
    if (history && within(event, history.el)) {
      const [undo, redo] = { historyUndo: ['undo', 'redo'], historyRedo: ['redo', 'undo'] }[event.inputType] ?? []
      if (undo) {
        // 一次改写可能分成几步，按一次就该全部撤掉
        const steps = history[undo].pop()
        for (let i = 1; i < steps; i++) command(undo)
        if (steps) history[redo].push(steps)
      } else if (event.isTrusted) history = null
    }
    // 在别处打分、填表不影响刚转化的那段
    if (session && within(event, session.field.el)) session = null
    hide()
    refresh()
  })
  on('keydown', event => {
    const { key, code } = event
    if ((event.shiftKey && /^(Arrow|Home|End|Page)/.test(key)) || ((event.metaKey || event.ctrlKey) && code === 'KeyA')) chosen = true
    else if (/^(Tab|Enter|F\d+)$/.test(key)) chosen = false
  })
  on('keydown', event => {
    if (event.key !== 'Escape' || !view || event.isComposing || shellParts.host.style.visibility === 'hidden') return
    // 只关按钮，不让外面的弹窗也跟着关掉
    event.preventDefault()
    event.stopImmediatePropagation()
    const { target } = view
    const focused = shellParts.root.activeElement
    hide()
    if (focused) target.field?.select(target.start, target.end)
    dismissed = target
  })

  // 输入框里面滚动时，它自己的位置没变
  on('scroll', () => { place = '' })
  on('resize', () => { place = '' })
  // 去了别的 frame 或窗口，这边的按钮就收起来
  on('blur', event => { if (event.target === window && !busy) hide() })
  on('focus', event => { if (event.target === window) refresh() })

  // ---------- 启动 ----------

  const listen = changes => { if (changes.settings) useSettings(changes.settings.newValue) }
  chrome.storage.sync.onChanged.addListener(listen)
  signal.addEventListener('abort', () => { try { chrome.storage.sync.onChanged.removeListener(listen) } catch {} })
  chrome.storage.sync.get('settings').then(saved => useSettings(saved.settings), () => {})
})()
