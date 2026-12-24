// 在真实 Chrome 里加载 extension/ 走一遍（需求第 9 节第 6 条）。用法：node test/e2e/run.mjs [名字里的字]
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { PAGES } from './pages.mjs'

const EXTENSION = fileURLToPath(new URL('../../extension', import.meta.url))
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'
const only = process.argv[2]
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'baizi-e2e-'))
const server = http.createServer((request, response) => {
  const body = PAGES[request.url]
  response.writeHead(body ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' }).end(body ?? '')
})
await new Promise(done => server.listen(0, '127.0.0.1', done))
const site = `http://127.0.0.1:${server.address().port}`

const context = await chromium.launchPersistentContext(profile, {
  // 没装 playwright 自带的浏览器就用系统的 Chrome
  channel: fs.existsSync(chromium.executablePath()) ? undefined : 'chrome',
  headless: true,
  viewport: { width: 900, height: 700 },
  args: ['--enable-unsafe-extension-debugging'],
  ignoreDefaultArgs: ['--disable-extensions'],
})
const cdp = await context.browser().newBrowserCDPSession()
const load = () => cdp.send('Extensions.loadUnpacked', { path: EXTENSION })

// 先开着一个网页再装插件，看它会不会补注入
const early = await context.newPage()
await early.goto(`${site}/textarea`)
const { id } = await load()

const errors = []
const watch = page => {
  page.on('pageerror', error => errors.push(String(error)))
  page.on('console', message => { if (message.type() === 'error' && !/404/.test(message.text())) errors.push(message.text()) })
  return page
}
const open = async url => {
  const page = watch(await context.newPage())
  await page.goto(url.startsWith('/') ? site + url : url)
  return page
}
const bubble = scope => scope.locator('st-bubble .bubble')
const button = (scope, name) => scope.locator('st-bubble button', { hasText: new RegExp(`${name}$`) })
const shows = (scope, name) => button(scope, name).waitFor({ timeout: 3000 })
const settled = page => page.waitForTimeout(350)
const hidden = async scope => { await settled(scope.page?.() ?? scope); assert.equal(await bubble(scope).count(), 0, '不该有按钮') }
const tipIs = async (scope, pattern) => {
  const tip = scope.locator('st-bubble .tip')
  await tip.waitFor({ timeout: 3000 })
  assert.match(await tip.textContent(), pattern)
}
const value = (scope, selector = '#t') => scope.locator(selector).evaluate(el => el.value ?? el.textContent)
const picked = (scope, selector = '#t') => scope.locator(selector).evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd))
const selectAll = async (scope, page, selector = '#t') => { await scope.locator(selector).click(); await page.keyboard.press(`${MOD}+a`) }
const settings = async next => {
  const page = await open(`chrome-extension://${id}/popup/popup.html`)
  await page.evaluate(next => (next ? chrome.storage.sync.set({ settings: next }) : chrome.storage.sync.clear()), next)
  await page.close()
}
const pasted = async page => {
  await page.locator('#paste').click()
  await page.keyboard.press(`${MOD}+v`)
  return value(page, '#paste')
}
/** 选好文字之后的完整流程：转化→换一版→还原→转化→撤销 */
const round = async (scope, page, { selector = '#t', read = () => value(scope, selector) } = {}) => {
  const before = await read()
  await shows(scope, '转化')
  await button(scope, '转化').click()
  await shows(scope, '换一版')
  const first = await read()
  assert.notEqual(first, before)
  assert.ok(!first.replace('@医院小王', '').includes('医院'), first)
  const versions = new Set([first])
  for (let i = 0; i < 3; i++) {
    const last = await read()
    await button(scope, '换一版').click()
    await page.waitForFunction(() => true)
    await assert.doesNotReject(async () => { for (let k = 0; k < 40 && (await read()) === last; k++) await page.waitForTimeout(25); assert.notEqual(await read(), last, '换一版没有变化') })
    versions.add(await read())
    await settled(page)
  }
  await button(scope, '还原').click()
  await shows(scope, '转化')
  assert.equal(await read(), before, '还原')
  await button(scope, '转化').click()
  await shows(scope, '换一版')
  assert.notEqual(await read(), before)
  await page.keyboard.press(`${MOD}+z`)
  await settled(page)
  assert.equal(await read(), before, '按一次撤销')
  return versions
}

const cases = []
const test = (name, run) => { if (!only || name.includes(only)) cases.push({ name, run }) }

test('装插件之前就打开的网页也能用，点按钮不丢焦点，结果保持选中', async () => {
  watch(early)
  await early.bringToFront()
  await selectAll(early, early)
  await shows(early, '转化')
  await button(early, '转化').click()
  await shows(early, '换一版')
  assert.equal(await picked(early), await value(early))
  assert.equal(await early.evaluate(() => t.blurs ?? 0), 0)
  assert.equal(await early.evaluate(() => document.activeElement.id), 't')
})

test('textarea：拖选时不出现，松开才出现；完整流程', async () => {
  const page = await open('/textarea')
  const box = await page.locator('#t').boundingBox()
  await page.mouse.move(box.x + 10, box.y + 20)
  await page.mouse.down()
  await page.mouse.move(box.x + 240, box.y + 20, { steps: 8 })
  await settled(page)
  assert.equal(await bubble(page).count(), 0, '没松开就出现了')
  await page.mouse.up()
  await shows(page, '转化')
  const chosen = await picked(page)
  const rest = (await value(page)).slice(chosen.length)
  await round(page, page)
  assert.ok((await value(page)).endsWith(rest))
  await page.close()
})

test('双击、Shift+方向键、全选都算；Esc、继续打字、点别处都会消失', async () => {
  const page = await open('/textarea')
  await page.locator('#t').dblclick({ position: { x: 30, y: 20 } })
  await shows(page, '转化')
  await page.keyboard.press('Escape')
  await hidden(page)
  await page.keyboard.press('ArrowLeft')
  for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowRight')
  await shows(page, '转化')
  await page.locator('#p').click()
  await hidden(page)
  await selectAll(page, page)
  await button(page, '转化').click()
  await shows(page, '换一版')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.type('好')
  await hidden(page)
  assert.ok((await value(page)).endsWith('好'))
  await page.close()
})

test('用键盘也能点按钮：Tab 到按钮，回车转化，焦点回到输入框', async () => {
  const page = await open('/textarea')
  await selectAll(page, page)
  await shows(page, '转化')
  const before = await value(page)
  await page.keyboard.press('Tab')
  assert.equal(await page.evaluate(() => document.activeElement.tagName), 'ST-BUBBLE')
  await settled(page)
  await page.keyboard.press('Enter')
  await shows(page, '换一版')
  assert.notEqual(await value(page), before)
  assert.equal(await page.evaluate(() => document.activeElement.id), 't')
  await page.close()
})

test('网页脚本伪造的点击不起作用', async () => {
  const page = await open('/textarea')
  await selectAll(page, page)
  await shows(page, '转化')
  const before = await value(page)
  await page.evaluate(() => document.querySelector('st-bubble').shadowRoot.querySelector('button').click())
  await settled(page)
  assert.equal(await value(page), before)
  await page.close()
})

test('input：完整流程；密码框、没有字、邮箱框不出现；超出字数不替换', async () => {
  const page = await open('/input')
  await selectAll(page, page)
  await round(page, page)
  for (const selector of ['#pw', '#shown', '#none', '#mail']) {
    await selectAll(page, page, selector)
    await hidden(page)
  }
  await selectAll(page, page, '#max')
  await settings({ rules: ['english'], enabled: true })
  await button(page, '转化').click()
  await tipIs(page, /^超出 \d+ 个字，放不下$/)
  assert.equal(await value(page, '#max'), '垃圾医院123'.slice(0, 7))
  await page.waitForTimeout(2700)
  assert.equal(await bubble(page).count(), 0, '提示 2.5 秒后消失')
  await page.close()
})

test('受控输入框（React 的做法）：状态跟着变；被网页改回去时提示并复制', async () => {
  const page = await open('/controlled')
  await selectAll(page, page)
  await round(page, page)
  assert.equal(await page.evaluate(() => t.state), await value(page))
  assert.ok(await page.evaluate(() => t.changes) >= 6)
  await selectAll(page, page, '#stuck')
  await button(page, '转化').click()
  await tipIs(page, /没能写进去，已复制/)
  assert.equal(await value(page, '#stuck'), '这家医院的服务态度太差了')
  await page.close()
})

test('contenteditable：格式、链接、嵌入块都保留，按一次撤销全部恢复', async () => {
  const page = await open('/rich')
  const html = () => page.locator('#t').evaluate(el => el.innerHTML)
  const original = await html()
  await selectAll(page, page)
  await shows(page, '转化')
  await button(page, '转化').click()
  await shows(page, '换一版')
  const shape = await page.locator('#t').evaluate(el => ({
    bold: el.querySelector('b')?.textContent, link: el.querySelector('a')?.textContent, at: el.querySelector('#at')?.textContent,
    paragraphs: el.querySelectorAll('p').length, items: [...el.querySelectorAll('li')].map(li => li.textContent), extra: el.querySelectorAll('font,[style],br').length,
  }))
  assert.ok(shape.bold && shape.bold !== '垃圾', JSON.stringify(shape))
  assert.ok(shape.link, '链接还在')
  assert.equal(shape.at, '@医院小王')
  assert.equal(shape.paragraphs, 2)
  assert.equal(shape.items.length, 2)
  assert.ok(!shape.items.includes('垃圾') && !shape.items.includes('差评'), shape.items.join())
  assert.equal(shape.extra, 0, await html())
  await page.keyboard.press(`${MOD}+z`)
  await settled(page)
  assert.equal(await html(), original, '撤销')
  await selectAll(page, page)
  await round(page, page)
  assert.equal(await page.locator('#t').evaluate(el => el.textContent), await page.evaluate(html => { const d = document.createElement('div'); d.innerHTML = html; return d.textContent }, original))
  await page.close()
})

test('contenteditable：纯文字、pre-wrap 多行', async () => {
  const page = await open('/plainrich')
  await selectAll(page, page)
  await round(page, page)
  await selectAll(page, page, '#pre')
  const versions = await round(page, page, { selector: '#pre' })
  for (const text of versions) assert.equal(text.split('\n').length, 4, JSON.stringify(text))
  await page.close()
})

test('自己管数据的编辑器（Lexical、Slate 一类）：数据和画面一致', async () => {
  const page = await open('/model')
  await selectAll(page, page)
  await shows(page, '转化')
  await button(page, '转化').click()
  await shows(page, '换一版')
  const lines = await page.locator('#t p').allTextContents()
  assert.deepEqual(lines, await page.evaluate(() => t.model))
  assert.ok(!/垃圾|医院|服务|态度/.test(lines.join()), lines.join())
  await button(page, '还原').click()
  await shows(page, '转化')
  assert.deepEqual(await page.evaluate(() => t.model), ['什么垃圾医院', '服务态度太差了'])
  await page.close()
})

test('写不进去的编辑器：自动复制并提示', async () => {
  const page = await open('/refuse')
  await selectAll(page, page)
  await button(page, '转化').click()
  await tipIs(page, /没能写进去，已复制，直接粘贴即可/)
  assert.equal(await value(page), '什么垃圾医院')
  const text = await pasted(page)
  assert.ok(text && !text.includes('垃圾'), text)
  await page.close()
})

test('模态框：按钮点得到，不会把框关掉，Esc 只关按钮', async () => {
  const page = await open('/modal')
  await selectAll(page, page)
  await shows(page, '转化')
  await page.keyboard.press('Escape')
  await hidden(page)
  assert.equal(await page.evaluate(() => d.open), true)
  await page.keyboard.press('ArrowRight')
  await selectAll(page, page)
  await round(page, page)
  await page.evaluate(() => d.close())
  await selectAll(page, page, '#j')
  await round(page, page, { selector: '#j' })
  assert.equal(await page.evaluate(() => js.dataset.closed), undefined)
  await page.close()
})

test('只读正文和只读输入框：转化并复制，不改网页', async () => {
  const page = await open('/read')
  const original = await value(page)
  await page.locator('#t').click({ clickCount: 3 })
  await shows(page, '转化并复制')
  await button(page, '转化并复制').click()
  await tipIs(page, /^已复制$/)
  assert.equal(await value(page), original)
  const text = await pasted(page)
  assert.ok(text.length > 8 && !/垃圾|医院|服务|态度/.test(text), text)
  await page.locator('#n').click({ clickCount: 3 })
  await hidden(page)
  await selectAll(page, page, '#ro')
  await shows(page, '转化并复制')
  await page.close()
})

test('shadow DOM 里的输入框，开放和封闭的都行', async () => {
  const page = await open('/shadow')
  for (const box of ['#open', '#closed']) for (const [index, key] of [[0, 'value'], [1, 'textContent']]) {
    const read = () => page.locator(box).evaluate((el, [index, key]) => el.inner.children[index][key], [index, key])
    const at = await page.locator(box).evaluate((el, index) => { const r = el.inner.children[index].getBoundingClientRect(); return [r.x + 20, r.y + 12] }, index)
    await page.mouse.click(...at)
    await page.keyboard.press(`${MOD}+a`)
    await round(page, page, { read })
  }
  await page.close()
})

test('iframe：普通、srcdoc、沙箱 srcdoc', async () => {
  const page = await open('/frames')
  for (const name of ['http', 'srcdoc', 'sandbox']) {
    const frame = page.frame({ name })
    await selectAll(frame, page)
    await round(frame, page)
  }
  await page.close()
})

test('按钮不挡字、不出屏幕，滚动时跟随，滚出去就藏起来', async () => {
  const page = await open('/long')
  const inside = async () => {
    const box = await bubble(page).boundingBox()
    assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= 900 && box.y + box.height <= 700, JSON.stringify(box))
    return box
  }
  await page.locator('#t').click({ position: { x: 20, y: 20 } })
  await page.keyboard.press(`${MOD}+ArrowUp`)
  await page.keyboard.press('Control+Home')
  await page.locator('#t').evaluate(el => { el.scrollTop = 0; el.setSelectionRange(0, 0) })
  for (let i = 0; i < 6; i++) await page.keyboard.press('Shift+ArrowRight')
  await shows(page, '转化')
  const area = await page.locator('#t').boundingBox()
  const box = await inside()
  // 第一行 25.6px 高，上面有 9px 边距
  assert.ok(Math.abs(box.y - (area.y + 9 + 25.6 + 8)) < 6, `${box.y} ${area.y}`)
  assert.ok(Math.abs(box.x - (area.x + 9 + 6 * 16 + 8)) < 6, `${box.x} ${area.x}`)
  await page.evaluate(() => scrollTo(0, 30))
  await settled(page)
  assert.ok(Math.abs((await inside()).y - (box.y - 30)) < 2, '跟随滚动')
  await page.evaluate(() => scrollTo(0, 1500))
  await settled(page)
  assert.equal(await page.locator('st-bubble').evaluate(el => getComputedStyle(el).visibility), 'hidden')
  // 选中的字贴着屏幕底边时翻到上方
  await page.locator('#end').evaluate(el => { scrollTo(0, 0); scrollBy(0, el.getBoundingClientRect().bottom - innerHeight + 2) })
  await page.locator('#end').click({ clickCount: 3 })
  await shows(page, '转化并复制')
  const text = await page.locator('#end').boundingBox()
  const flipped = await inside()
  assert.ok(flipped.y + flipped.height <= text.y + 1, JSON.stringify([flipped, text]))
  await page.close()
})

test('输入法组字时不出现', async () => {
  const page = await open('/textarea')
  await page.locator('#t').click()
  const session = await context.newCDPSession(page)
  await session.send('Input.imeSetComposition', { text: 'zhongwen', selectionStart: 0, selectionEnd: 8 })
  await hidden(page)
  await session.send('Input.insertText', { text: '中文' })
  await hidden(page)
  await selectAll(page, page)
  await shows(page, '转化')
  await page.close()
})

test('可换的写法很少时，换一版要么真的变，要么说没有了', async () => {
  await settings({ rules: ['emoji'], enabled: true })
  const page = await open('/textarea')
  await page.locator('#t').fill('垃圾')
  await selectAll(page, page)
  await button(page, '转化').click()
  await shows(page, '换一版')
  const first = await value(page)
  await button(page, '换一版').click()
  await tipIs(page, /没有别的写法了/)
  assert.equal(await value(page), first)
  await shows(page, '还原')
  await button(page, '还原').click()
  await shows(page, '转化')
  assert.equal(await value(page), '垃圾')
  await page.locator('#t').fill('犹豫')
  await selectAll(page, page)
  await button(page, '转化').click()
  await tipIs(page, /这段没有能改的字，到插件里多开几种试试/)
  await page.close()
})

test('弹窗：各组分别开关、细选、记住上次，已打开的网页立刻生效；示例里每种规则都看得出', async () => {
  const page = await open('/textarea')
  const popup = await open(`chrome-extension://${id}/popup/popup.html`)
  const rules = popup.locator('.st-rule')
  const group = name => popup.locator('.st-group .st-switch', { hasText: name })
  const on = () => popup.locator('.st-rule[aria-pressed=true] .st-rule-name').allTextContents()
  // 默认四组都开着；关掉一组不影响别的，细选过的再打开时照旧
  assert.equal(await popup.locator('.st-group .st-switch[aria-checked=true]').count(), 4)
  await popup.locator('.st-rule', { hasText: '拼音' }).click()
  await popup.locator('.st-rule', { hasText: '谐音' }).click()
  await group('谐音拼音').click()
  assert.deepEqual(await on(), ['表情', '数字', '英文', '形近'])
  await popup.reload()
  await group('谐音拼音').click()
  assert.deepEqual(await on(), ['拼音', '表情', '数字', '英文', '形近'])
  for (const name of ['谐音拼音', '表情', '中英混写', '改字形']) await group(name).click()
  assert.deepEqual(await on(), [])
  await rules.first().click()
  assert.equal(await popup.locator('.st-rule[aria-pressed=true]').count(), 1)
  for (let i = 0; i < 10; i++) {
    if (i) { await rules.nth(i).click(); await rules.nth(i - 1).click() }
    assert.ok(await popup.locator('.st-sample mark').count() > 0, `第 ${i + 1} 种规则在示例里看不出`)
  }
  await rules.last().click()
  await group('表情').click()
  await page.bringToFront()
  await page.locator('#t').fill('医院3天')
  await selectAll(page, page)
  await button(page, '转化').click()
  await shows(page, '换一版')
  assert.match(await value(page), /^🏥(3️⃣|③)天$/)
  await popup.bringToFront()
  await group('表情').click()
  assert.match(await popup.locator('.st-sample').textContent(), /至少打开一种/)
  await page.bringToFront()
  await hidden(page)
  await selectAll(page, page)
  await hidden(page)
  await popup.bringToFront()
  await group('谐音拼音').click()
  await group('表情').click()
  await popup.locator('.st-head .st-switch').click()
  await page.bringToFront()
  await page.locator('#p').click()
  await selectAll(page, page)
  await hidden(page)
  await popup.bringToFront()
  await popup.locator('.st-head .st-switch').click()
  await page.bringToFront()
  await page.locator('#p').click()
  await selectAll(page, page)
  // 选中的还是刚才改出来的那段，所以能接着换一版或还原
  await shows(page, '还原')
  await page.locator('#t').fill('垃圾医院')
  await selectAll(page, page)
  await shows(page, '转化')
  await page.close()
  await popup.close()
})

test('多段富文本：转化时接着打字、换框、发布，都不丢字也不写一半', async () => {
  await settings()
  const line = '什么垃圾医院，服务态度太差。'
  for (const wait of [0, 10, 30, 60, 150]) {
    const page = await open('/many')
    await selectAll(page, page)
    await shows(page, '转化')
    await button(page, '转化').click()
    await page.waitForTimeout(wait)
    await page.locator('#title').click()
    await page.keyboard.type('my title')
    await page.locator('#send').click()
    assert.equal(await value(page, '#title'), 'my title', `等 ${wait}ms`)
    const lines = await page.locator('#t p').allTextContents()
    assert.equal(lines.length, 20)
    const changed = lines.filter(x => x !== line).length
    assert.ok(changed === 0 || changed === 20, `等 ${wait}ms，改了 ${changed} 段`)
    await page.close()
  }
})

test('多段富文本：转化、换一版、还原后，撤销和重做都是整次的', async () => {
  const page = await open('/many')
  const original = await value(page)
  await selectAll(page, page)
  await button(page, '转化').click()
  await shows(page, '换一版')
  const first = await value(page)
  await button(page, '换一版').click()
  await page.waitForTimeout(500)
  const second = await value(page)
  for (const [keys, want] of [['z', first], ['z', original], ['Shift+z', first], ['Shift+z', second]]) {
    await page.keyboard.press(`${MOD}+${keys}`)
    await settled(page)
    assert.equal(await value(page), want, keys)
  }
  await page.close()
})

test('网页过滤表情或限制字数：原文一个字不少，照提示粘贴正好替换', async () => {
  const text = '这家医院太差，手和腿都摔伤了，等了2个月，大家不要去'
  await settings({ rules: ['emoji', 'english', 'number'], enabled: true })
  const page = await open('/filter')
  for (const selector of ['#t', '#cap']) for (let i = 0; i < 4; i++) {
    await selectAll(page, page, selector)
    await shows(page, '转化')
    await button(page, '转化').click()
    await tipIs(page, /没能写进去，已复制/)
    assert.equal(await value(page, selector), text)
    await page.waitForTimeout(1500)
    await tipIs(page, /没能写进去/)
    await page.keyboard.press('Escape')
  }
  await page.close()
})

test('换一版写不进去时，仍能还原到原文', async () => {
  await settings()
  const page = await open('/filter')
  await page.locator('#area').press('End')
  await selectAll(page, page, '#area')
  await button(page, '转化').click()
  await shows(page, '换一版')
  const first = await value(page, '#area')
  await page.evaluate(() => { area.strict = true })
  await button(page, '换一版').click()
  await tipIs(page, /没能写进去/)
  assert.equal(await value(page, '#area'), first)
  await page.evaluate(() => { area.strict = false })
  await shows(page, '还原')
  await button(page, '还原').click()
  await shows(page, '转化')
  assert.equal(await value(page, '#area'), '这家医院收费太贵')
  await page.close()
})

test('转化时输入框被网页换掉或藏起来：不写到别的框里', async () => {
  // 点击和网页动手谁先到不一定，几个时间都试
  for (const how of ['remove', 'hide', 'replace']) for (const wait of [10, 25, 40]) {
    const page = await open('/swap')
    await selectAll(page, page)
    await shows(page, '转化')
    const box = await button(page, '转化').boundingBox()
    await page.mouse.move(box.x + 5, box.y + 5)
    await page.evaluate(([how, wait]) => { setTimeout(() => {
      const old = t
      if (how === 'hide') old.style.display = 'none'
      else if (how === 'remove') old.remove()
      else { const next = old.cloneNode(true); next.value = old.value; next.id = 'new'; old.replaceWith(next) }
      ;(document.querySelector('#new') ?? other).focus()
    }, wait) }, [how, wait])
    await page.mouse.down()
    await page.mouse.up()
    await settled(page)
    assert.equal(await value(page, '#other'), '别的内容', `${how} ${wait}ms`)
    if (how === 'replace') assert.ok((await value(page, '#new')).length < 20 && !/^什么垃圾医院./.test(await value(page, '#new')), await value(page, '#new'))
    await page.close()
  }
})

test('Tab 填表不出现按钮、不抢焦点；打分后还能还原', async () => {
  const page = await open('/form')
  await page.locator('#name').click()
  await page.keyboard.press('Tab')
  await hidden(page)
  await page.keyboard.press('Tab')
  await page.keyboard.type('abc ')
  assert.equal(await value(page, '#next'), 'abc ')
  assert.equal(await value(page), '幸福路医院旁边')
  await page.evaluate(() => { t.focus(); t.select() })
  await hidden(page)
  await selectAll(page, page)
  await button(page, '转化').click()
  await shows(page, '换一版')
  await page.locator('#star').click()
  await hidden(page)
  await selectAll(page, page)
  await shows(page, '还原')
  await button(page, '还原').click()
  await shows(page, '转化')
  assert.equal(await value(page), '幸福路医院旁边')
  await page.close()
})

test('弹窗试写：边写边转、换一版、复制、清空，关掉弹窗再打开还在', async () => {
  const url = `chrome-extension://${id}/popup/popup.html`
  let popup = await open(url)
  const input = popup.locator('.st-input'), out = popup.locator('.st-sample'), note = popup.locator('.st-note')
  const act = name => popup.getByRole('button', { name, exact: true })
  // 没写字时是例句，打开就能直接写
  assert.match(await note.textContent(), /例句/)
  assert.ok(await out.locator('mark').count() > 0)
  assert.ok(await act('复制').isDisabled())
  assert.ok(await act('清空').isHidden())
  await popup.keyboard.type('你就是个傻逼，滚开')
  const first = await out.textContent()
  assert.doesNotMatch(first, /傻逼|滚开/)
  assert.match(first, /^你.*，/)
  await act('换一版').click()
  const second = await out.textContent()
  assert.notEqual(second, first)
  assert.doesNotMatch(second, /傻逼|滚开/)
  await act('复制').click()
  await act('已复制').waitFor({ timeout: 3000 })
  const page = await open('/textarea')
  await page.locator('#t').fill('')
  await page.locator('#t').click()
  await page.keyboard.press(`${MOD}+v`)
  assert.equal(await value(page), second)
  await page.close()
  // 再打开时字和这一版写法都在，写的字不进同步的设置
  await popup.close()
  popup = await open(url)
  const again = { input: popup.locator('.st-input'), out: popup.locator('.st-sample'), note: popup.locator('.st-note') }
  assert.equal(await again.input.inputValue(), '你就是个傻逼，滚开')
  assert.equal(await again.out.textContent(), second)
  assert.doesNotMatch(await popup.evaluate(async () => JSON.stringify([await chrome.storage.sync.get(), await chrome.storage.local.get()])), /傻逼/)
  // 换行保留；开关写法立刻作用在自己写的字上；没有能改的字、全关、太长都有说明
  await again.input.fill('医院\n医院')
  assert.match(await again.out.textContent(), /\n/)
  const group = name => popup.locator('.st-group .st-switch', { hasText: name })
  for (const name of ['谐音拼音', '中英混写', '改字形']) await group(name).click()
  assert.equal(await again.out.textContent(), '🏥\n🏥')
  await again.input.fill('的')
  assert.match(await again.note.textContent(), /没有能改的字/)
  await group('表情').click()
  assert.match(await again.out.textContent(), /至少打开一种/)
  for (const name of ['谐音拼音', '表情', '中英混写', '改字形']) await group(name).click()
  await again.input.fill('医'.repeat(50001))
  assert.match(await again.out.textContent(), /太长了/)
  // 长文字在框里滚动，弹窗高度不变，不超过 Chrome 允许的 600
  await popup.setViewportSize({ width: 360, height: 600 })
  await again.input.fill('这家医院的服务员态度太差了。\n'.repeat(200))
  assert.ok(await popup.evaluate(() => document.body.scrollHeight) <= 592)
  assert.ok(await popup.evaluate(() => document.documentElement.scrollWidth) <= 360)
  await popup.getByRole('button', { name: '清空', exact: true }).click()
  assert.equal(await again.input.inputValue(), '')
  assert.match(await again.note.textContent(), /例句/)
  // 输入法拼字时不转，选好字才转
  const ime = await context.newCDPSession(popup)
  await ime.send('Input.imeSetComposition', { text: 'yiyuan', selectionStart: 6, selectionEnd: 6 })
  assert.match(await again.note.textContent(), /例句/)
  await ime.send('Input.insertText', { text: '医院' })
  await popup.waitForFunction(() => !/例句/.test(document.querySelector('.st-note').textContent))
  assert.doesNotMatch(await again.out.textContent(), /医院|yiyuan/)
  await popup.reload()
  assert.equal(await popup.locator('.st-input').inputValue(), '医院')
  await popup.getByRole('button', { name: '清空', exact: true }).click()
  await popup.reload()
  assert.equal(await popup.locator('.st-input').inputValue(), '')
  await popup.close()
})

test('组件式弹窗、全屏里按钮点得到', async () => {
  for (const url of ['/slots', '/full']) {
    const page = await open(url)
    if (url === '/full') { await page.locator('#go').click(); await page.waitForFunction(() => document.fullscreenElement) }
    await selectAll(page, page)
    const before = await value(page)
    await shows(page, '转化')
    await button(page, '转化').click()
    await shows(page, '换一版')
    assert.notEqual(await value(page), before, url)
    await page.close()
  }
})

test('选中英文、网址不出现；勾了“字母”时英文出现', async () => {
  const page = await open('/english')
  for (const selector of ['#p', '#u']) { await page.locator(selector).click({ clickCount: 3 }); await hidden(page) }
  await settings({ rules: ['latin'], enabled: true })
  await page.locator('#p').click({ clickCount: 3 })
  await shows(page, '转化并复制')
  await page.locator('#u').click({ clickCount: 3 })
  await hidden(page)
  await settings()
  await page.close()
})

test('同时只有一个按钮；复制后按键不再冒出来', async () => {
  const page = await open('/two')
  await page.locator('#p').click({ clickCount: 3 })
  await shows(page, '转化并复制')
  const frame = page.frame({ name: 'a' })
  await selectAll(frame, page)
  await shows(frame, '转化')
  await hidden(page)
  await page.locator('#p').click({ clickCount: 3 })
  await shows(page, '转化并复制')
  await hidden(frame)
  await button(page, '转化并复制').click()
  await tipIs(page, /已复制/)
  await page.waitForTimeout(2700)
  await page.keyboard.press('ArrowDown')
  await hidden(page)
  await page.close()
})

test('位置：缩放、布局变化后贴着字，让开网页的工具条', async () => {
  let page = await open('/zoom')
  for (const selector of ['#t', '#s']) {
    await selectAll(page, page, selector)
    await shows(page, '转化')
    const area = await page.locator(selector).boundingBox(), box = await bubble(page).boundingBox()
    assert.ok(box.y > area.y + 30 && box.y < area.y + 90, `${selector} ${JSON.stringify([area, box])}`)
    assert.ok(box.x > area.x + 100 && box.x < area.x + 290, `${selector} ${JSON.stringify([area, box])}`)
  }
  await page.close()
  page = await open('/textarea')
  await selectAll(page, page)
  await shows(page, '转化')
  const before = await bubble(page).boundingBox()
  await page.evaluate(() => { const d = document.createElement('div'); d.style.height = '200px'; document.body.prepend(d) })
  await settled(page)
  assert.ok(Math.abs((await bubble(page).boundingBox()).y - before.y - 200) < 2)
  await page.close()
  page = await open('/toolbar')
  await page.evaluate(() => { p.style.marginTop = '20px'; bar.style.top = `${p.getBoundingClientRect().bottom + 4}px` })
  await page.locator('#p').click({ clickCount: 3 })
  await shows(page, '转化并复制')
  await page.waitForTimeout(500)
  const bar = await page.locator('#bar').boundingBox(), box = await bubble(page).boundingBox()
  assert.ok(box.y + box.height <= bar.y, JSON.stringify([bar, box]))
  await page.close()
})

test('被格式或 @块 切开的词、看不见的字：还原后和原来一模一样', async () => {
  for (const rules of [['english', 'emoji'], ['homophone', 'shape', 'emoji', 'english', 'number']]) {
    await settings({ rules, enabled: true })
    const page = await open('/split')
    const html = () => page.locator('#t').evaluate(el => el.innerHTML)
    const original = await html()
    for (let i = 0; i < 4; i++) {
      await selectAll(page, page)
      await shows(page, '转化')
      await button(page, '转化').click()
      await shows(page, '还原')
      assert.notEqual(await html(), original)
      await button(page, '还原').click()
      await shows(page, '转化')
      assert.equal(await html(), original)
    }
    await page.close()
  }
  await settings()
})

test('插件更新后，开着的网页不刷新也能继续用，按钮只有一个', async () => {
  const page = await open('/textarea')
  await selectAll(page, page)
  await button(page, '转化').click()
  await shows(page, '换一版')
  await load()
  await page.waitForTimeout(1000)
  await page.locator('#p').click()
  await selectAll(page, page)
  await shows(page, '转化')
  assert.equal(await page.locator('st-bubble').count(), 1)
  const before = await value(page)
  await button(page, '转化').click()
  await shows(page, '换一版')
  assert.notEqual(await value(page), before)
  await page.close()
})

test('同一网页连着注入两次，只有后一份在工作', async () => {
  const page = await open('/textarea')
  const popup = await open(`chrome-extension://${id}/popup/popup.html`)
  await page.bringToFront()
  await selectAll(page, page)
  await shows(page, '转化')
  await popup.evaluate(async url => {
    const tabs = await chrome.tabs.query({})
    const { js } = chrome.runtime.getManifest().content_scripts[0]
    const inject = tab => chrome.scripting.executeScript({ target: { tabId: tab.id }, files: js })
    await Promise.all(tabs.filter(tab => tab.url === url).flatMap(tab => [inject(tab), inject(tab)]))
  }, page.url())
  await settled(page)
  await shows(page, '转化')
  assert.equal(await page.locator('st-bubble').count(), 1)
  await popup.close()
  await page.close()
})

let failed = 0
for (const { name, run } of cases) {
  await settings(null)
  errors.length = 0
  const start = performance.now()
  try {
    await run()
    assert.deepEqual(errors, [], '网页或脚本报错')
    console.log(`✔ ${name} (${Math.round(performance.now() - start)}ms)`)
  } catch (error) {
    failed++
    console.log(`✖ ${name}\n${String(error.stack ?? error).split('\n').slice(0, 14).join('\n')}`)
    for (const page of context.pages()) if (page !== early && !page.url().startsWith('about:')) await page.close()
  }
}
console.log(`${context.browser().version()}：${cases.length - failed} 通过，${failed} 失败`)
await context.close()
server.close()
fs.rmSync(profile, { recursive: true, force: true })
process.exit(failed ? 1 : 0)
