// 生成 store/ 里的商店截图和宣传图。截图里的按钮和弹窗都是插件真实运行的样子。
// 用法：npm run store-images
import http from 'node:http'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const root = fileURLToPath(new URL('..', import.meta.url))
const save = name => ({ path: `${root}store/${name}.png` })
const FONT = '"PingFang SC", "Microsoft YaHei", system-ui, sans-serif'
const TEXT = '周末和朋友去爬山，走了3个小时，腿都酸了。山上的风景很好看，下山以后吃了一碗牛肉面，回家倒头就睡。'
const PAGE = `<!doctype html><meta charset="utf-8"><title>写日记</title><style>
  * { box-sizing: border-box } body { margin: 0; background: #f3f5f9; color: #1c2433; font: 26px/1.75 ${FONT} }
  header { padding: 20px 72px; background: #fff; border-bottom: 1px solid #dde2ea; font-size: 22px; font-weight: 600 }
  main { width: 1136px; margin: 36px auto; padding: 36px 44px 40px; background: #fff; border: 1px solid #dde2ea }
  h1 { margin: 0 0 18px; font-size: 34px; line-height: 1.4 }
  textarea { display: block; width: 100%; height: 270px; padding: 18px 22px; border: 2px solid #b8c1cf; font: inherit; resize: none; outline-color: #56709c }
  h2 { margin: 32px 0 6px; font-size: 24px } p { margin: 0 }
</style><header>我的日记</header><main><h1>周末爬山</h1><textarea id="t">${TEXT}</textarea>
<h2>昨天</h2><p id="p">晚上和家人看了一场电影，走路回家，路上下雨了。</p></main>`

const server = http.createServer((_, res) => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(PAGE)).listen(0, '127.0.0.1')
await new Promise(done => server.once('listening', done))
const ctx = await chromium.launchPersistentContext('', {
  channel: 'chrome', headless: true, viewport: { width: 1280, height: 800 },
  args: ['--enable-unsafe-extension-debugging'], ignoreDefaultArgs: ['--disable-extensions'],
})
const cdp = await ctx.browser().newBrowserCDPSession()
const { id } = await cdp.send('Extensions.loadUnpacked', { path: `${root}extension` })

const page = await ctx.newPage()
await page.goto(`http://127.0.0.1:${server.address().port}`)
const button = name => page.locator('st-bubble button', { hasText: name })
await page.click('#t')
await page.keyboard.press('Meta+a')
await button('转化').waitFor()
await page.waitForTimeout(400)
await page.screenshot(save('截图1-选中文字'))
await button('转化').click()
await button('还原').waitFor()
await page.waitForTimeout(400)
// 每次转化的写法是随机的，换到好读的一版再截图：英文最多一个，关键的词还在
const readable = text => (text.match(/[a-z]+/gi) ?? []).length === 1 && ['小时', '好看', '🏠'].every(w => text.includes(w))
for (let i = 0; i < 200 && !readable(await page.inputValue('#t')); i++) {
  await button('换一版').click()
  await page.waitForTimeout(120)
}
const result = await page.inputValue('#t')
if (!readable(result)) throw new Error(`没换到好读的一版：${result}`)
console.log(result)
await page.waitForTimeout(300)
await page.screenshot(save('截图2-一键转化'))

// 弹窗在 Chrome 里是单独的小窗口，截不到一起，所以把它的真实截图贴在网页右上角
const shot = async scheme => {
  const popup = await ctx.newPage()
  await popup.emulateMedia({ colorScheme: scheme })
  await popup.setViewportSize({ width: 360, height: 592 })
  await popup.goto(`chrome-extension://${id}/popup/popup.html`)
  await popup.locator('.st-group').first().waitFor()
  await popup.locator('.st-input').fill('周末和朋友去爬山，走了3个小时，腿都酸了。')
  await popup.locator('.st-input').blur()
  const cdpPage = await ctx.newCDPSession(popup)
  await cdpPage.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 592, deviceScaleFactor: 3, mobile: false })
  const { data } = await cdpPage.send('Page.captureScreenshot', { format: 'png' })
  await popup.close()
  return data
}
const popupImage = await shot('light')
await page.bringToFront()
await page.click('h1')
await page.evaluate(src => {
  const img = new Image()
  img.src = `data:image/png;base64,${src}`
  img.style = 'position:fixed;top:12px;right:24px;width:470px;border-radius:10px;box-shadow:0 0 0 1px #0002,0 10px 36px #0005'
  document.body.append(img)
  return img.decode()
}, popupImage)
await page.screenshot(save('截图3-选择写法'))

await page.reload()
await page.click('#p', { clickCount: 3 })
await button('转化并复制').waitFor()
await page.waitForTimeout(400)
await page.screenshot(save('截图4-网页正文也能用'))

// 宣传图：商店建议少放字、颜色饱和、铺满
const promo = async (name, width, height, k) => {
  await page.setViewportSize({ width, height })
  await page.setContent(`<!doctype html><meta charset="utf-8"><style>
    body { margin: 0; height: 100vh; display: grid; place-items: center; background: #0a4bb3; color: #fff; font-family: ${FONT} }
    i { position: fixed; inset: ${10 * k}px; border: ${3 * k}px solid #fff; border-radius: ${14 * k}px }
    b { display: block; font-size: ${104 * k}px; line-height: 1; letter-spacing: .08em; text-indent: .08em; text-align: center }
    div { display: flex; gap: ${10 * k}px; margin-top: ${22 * k}px; justify-content: center }
    span { display: grid; place-items: center; min-width: ${40 * k}px; height: ${40 * k}px; padding: 0 ${8 * k}px; border-radius: ${5 * k}px; background: #fff; color: #0a4bb3; font-size: ${25 * k}px; font-weight: 600 }
  </style><i></i><main><b>白字</b><div><span>蛇</span><span>👋</span><span>leg</span><span>卜</span></div></main>`)
  await page.screenshot(save(name))
}
await promo('宣传图-小-440x280', 440, 280, 1)
await promo('宣传图-大-1400x560', 1400, 560, 2)
await ctx.close()
server.close()
