// 端到端测试用的网页，由 run.mjs 起的本地服务器提供
const TEXT = '什么垃圾医院，腿摔伤了，居然等了几个月。'
const page = body => `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>测试页</title>
<style>body{font:16px/1.6 system-ui;margin:40px} textarea,input,[contenteditable]{font:16px/1.6 system-ui;width:480px;padding:8px;border:1px solid #888} input{display:block;margin-bottom:60px} textarea{height:120px}</style>
<body>${body}</body></html>`

// React 受控输入框的做法：在节点上拦截 value，记住上次的值，input 事件里值没变就不触发 onChange，
// 触发后再按状态把值写回去
const controlled = `
function control(el, reduce) {
  const proto = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')
  let state = el.value, tracked = el.value
  Object.defineProperty(el, 'value', { configurable: true, get() { return proto.get.call(this) }, set(v) { tracked = v; proto.set.call(this, v) } })
  document.addEventListener('input', e => {
    if (e.target !== el) return
    const now = proto.get.call(el)
    if (now === tracked) return
    tracked = now
    el.changes = (el.changes ?? 0) + 1
    state = reduce(now, state)
    Promise.resolve().then(() => { if (proto.get.call(el) !== state) el.value = state })
    el.state = state
  })
}`

export const PAGES = {
  '/textarea': page(`<textarea id="t">${TEXT}</textarea><p id="p">旁边的空白</p><script>t.addEventListener('blur', () => { t.blurs = (t.blurs ?? 0) + 1 })</script>`),
  '/input': page(`<input id="t" value="这家医院的服务态度太差了"><input id="long" style="width:120px" value="${TEXT.repeat(3)}"><input id="pw" type="password" value="垃圾医院"><input id="shown" type="text" autocomplete="current-password" value="垃圾医院"><input id="none" value="123，。！ a 😡"><input id="max" maxlength="6" value="垃圾医院123"><input id="mail" type="email" value="hospital@example.com">`),
  '/controlled': page(`<input id="t" value="这家医院的服务态度太差了"><input id="stuck" value="这家医院的服务态度太差了"><script>${controlled}
    control(t, now => now); control(stuck, (now, old) => old)</script>`),
  '/rich': page(`<div id="t" contenteditable><p>什么<b>垃圾</b>医院，<a href="#x">腿摔伤</a>了，再说垃<i>圾</i>两个字</p><p>服务态度太差，<span contenteditable="false" id="at">@医院小王</span> 居然等了几个月</p><ul><li>垃圾</li><li>差评</li></ul></div>`),
  '/plainrich': page(`<div id="t" contenteditable>${TEXT}</div><div id="pre" contenteditable style="white-space:pre-wrap">第一行垃圾医院\n第二行服务态度太差\n\n第四行差评</div>`),
  // Lexical、Slate 这类编辑器：拦下 beforeinput，改自己的数据，再异步重画
  '/model': page(`<div id="t" contenteditable></div><script>
    let model = ['什么垃圾医院', '服务态度太差了']
    const draw = () => t.replaceChildren(...model.map(s => { const p = document.createElement('p'); const span = document.createElement('span'); span.textContent = s; p.append(span); return p }))
    draw()
    t.addEventListener('beforeinput', e => {
      e.preventDefault()
      if (e.inputType !== 'insertText') return
      const r = e.getTargetRanges()[0]
      const line = n => [...t.children].findIndex(p => p.contains(n))
      const i = line(r.startContainer)
      if (i !== line(r.endContainer)) return
      model[i] = model[i].slice(0, r.startOffset) + e.data + model[i].slice(r.endOffset)
      t.model = model
      Promise.resolve().then(draw)
    })</script>`),
  '/refuse': page(`<div id="t" contenteditable>什么垃圾医院</div><textarea id="paste"></textarea><script>t.addEventListener('beforeinput', e => e.preventDefault())</script>`),
  '/modal': page(`<dialog id="d"><textarea id="t">${TEXT}</textarea></dialog>
    <div id="js" style="position:fixed;left:40px;top:320px;padding:20px;background:#eee"><textarea id="j">${TEXT}</textarea></div>
    <script>d.showModal(); document.addEventListener('pointerdown', e => { if (!js.contains(e.target) && !d.open) js.dataset.closed = 1 })</script>`),
  '/read': page(`<p id="t">门诊楼一层的<b>垃圾</b>医院，服务态度太差。</p><p id="n">12345</p><textarea id="ro" readonly>什么垃圾医院</textarea><textarea id="paste"></textarea>`),
  '/shadow': page(`<x-box id="open"></x-box><x-box id="closed"></x-box><script>
    for (const el of [document.querySelector('#open'), document.querySelector('#closed')]) {
      const root = el.attachShadow({ mode: el.id })
      root.innerHTML = '<textarea style="width:400px;height:80px">什么垃圾医院</textarea><div contenteditable style="width:400px">服务态度太差了</div>'
      el.inner = root
    }</script>`),
  '/frames': page(`<iframe name="http" src="/textarea" width="600" height="260"></iframe>
    <iframe name="srcdoc" width="600" height="200" srcdoc="<textarea id=t style='width:400px;height:100px'>什么垃圾医院</textarea>"></iframe>
    <iframe name="sandbox" sandbox="allow-scripts" width="600" height="200" srcdoc="<textarea id=t style='width:400px;height:100px'>什么垃圾医院</textarea>"></iframe>`),
  '/long': page(`<textarea id="t" style="height:100px">${`${TEXT}\n`.repeat(30)}</textarea><div style="height:3000px"></div><p id="end">${TEXT}</p>`),
  '/many': page(`<input id="title"><button id="send" onclick="t.sent = t.innerText">发布</button><div id="t" contenteditable>${'<p>什么垃圾医院，服务态度太差。</p>'.repeat(20)}</div>`),
  // 网页用脚本去掉表情，或限制字数
  '/filter': page(`<div id="t" contenteditable>这家医院太差，手和腿都摔伤了，等了2个月，大家不要去</div><div id="cap" contenteditable>这家医院太差，手和腿都摔伤了，等了2个月，大家不要去</div><textarea id="area">这家医院收费太贵</textarea><textarea id="paste"></textarea><script>
    const strip = s => s.replace(/[\\p{Extended_Pictographic}\\u20e3\\ufe0f]/gu, '')
    t.addEventListener('input', () => { if (strip(t.innerText) !== t.innerText) t.innerText = strip(t.innerText) })
    cap.addEventListener('input', () => { if (cap.innerText.length > 27) cap.innerText = cap.innerText.slice(0, 27) })
    area.addEventListener('input', () => { if (area.strict) area.value = area.last; else area.last = area.value })</script>`),
  '/form': page(`<input id="name" value="小王"><input id="t" value="幸福路医院旁边"><input id="next"><label><input type="radio" id="star" style="width:20px">五星</label>`),
  '/swap': page(`<textarea id="t">什么垃圾医院</textarea><textarea id="other">别的内容</textarea>`),
  '/slots': page(`<my-dialog><textarea id="t">${TEXT}</textarea></my-dialog><script>
    const root = document.querySelector('my-dialog').attachShadow({ mode: 'open' })
    root.innerHTML = '<dialog><slot></slot></dialog>'
    root.querySelector('dialog').showModal()</script>`),
  '/full': page(`<div id="box" style="background:#fff"><button id="go" onclick="box.requestFullscreen()">全屏</button><textarea id="t">${TEXT}</textarea></div>`),
  '/english': page(`<p id="p">The hospital staff were friendly and explained everything clearly.</p><p id="u">https://example.com/hospital</p>`),
  '/two': page(`<p id="p">什么垃圾医院</p><iframe name="a" src="/textarea" width="600" height="260"></iframe>`),
  '/zoom': page(`<style>html{zoom:1.5}</style><textarea id="t" style="width:200px">什么垃圾医院</textarea><div style="transform:scale(1.4);transform-origin:0 0"><textarea id="s" style="width:200px">什么垃圾医院</textarea></div>`),
  '/toolbar': page(`<p id="p">什么垃圾医院</p><div id="bar" style="position:absolute;left:0;top:70px;width:400px;height:60px;background:#ddd" hidden>复制 划线</div><script>document.addEventListener('mouseup', () => setTimeout(() => { bar.hidden = false }, 200))</script>`),
  '/split': page(`<div id="t" contenteditable>这家医<b>院</b>很大，医<span contenteditable="false">@王</span>院，垃圾<span style="display:none">垃圾隐藏</span></div>`),
}
