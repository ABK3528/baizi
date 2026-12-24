import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import '../extension/engine/engine.js'

const { StarText } = globalThis
const read = path => fs.readFileSync(new URL(path, import.meta.url), 'utf8')
const ALL = StarText.RULES.map(r => r.id)
const MIX = StarText.DEFAULTS.rules
// 默认、每组单开、全开
const PLANS = [MIX, ...StarText.GROUPS.map(g => g.rules), ALL].map(rules => ({ rules }))
const seeds = n => Array.from({ length: n }, (_, i) => i + 1)

// 逻辑测试只用这份小词库，不受真实词库增减影响
const MINI = {
  homophone: {
    什么: ['蛇么', '神马'], 垃圾: ['辣姬'], 居然: ['菊然'], 医院: ['医苑'], 手机: ['手基'], 服务员: ['服务圆', '服雾员'], 人工客服: ['人工刻服', '仁工刻服'],
    院: ['苑'], 评: ['坪'], 术: ['述'], 吃: ['痴'], 不: ['布'], 上: ['尚'], 三: ['叁'], 家: ['佳'], 天: ['添'], 朋: ['棚'], 友: ['有'], 苹: ['平'], 果: ['裹'], 工: ['公'], 服: ['伏'], 电: ['店'], 影: ['颖'], 走: ['奏'], 跑: ['炮'],
  },
  emoji: { 手: ['👋'], 月: ['🈷️'], 医院: ['🏥'], 苹果: ['🍎'], 手机: ['📱'], 电影: ['🎬'], 家: ['🏠'], 雨: ['🌧️'], 员: ['👤'] },
  shape: { 不: ['卜'], 天: ['夭'], 术: ['木'], 三: ['彡'], 友: ['发'] },
  split: { 好: ['女子'], 朋: ['月月'], 服: ['月艮'] },
  english: { 腿: ['leg'], 手: ['hand'], 医院: ['hospital'], 苹果: ['apple'], 朋友: ['friend'], 买: ['buy'], 走: ['go'] },
  pinyin: { 圾: ['ji'], 垃: ['la'], 院: ['yuan'], 医: ['yi'], 评: ['ping'], 苹: ['ping'], 腿: ['tui'], 朋: ['peng'] },
  trad: { 国: ['國'], 医: ['醫'], 术: ['術'], 机: ['機'], 电: ['電'] },
  priority: ['垃圾', '医院', '差评', '手术', '难吃', '服务', '客服', '人工', '服务员'],
  t2s: '國国醫医術术機机電电麼么難难',
}
const mini = (text, rules, seed) => {
  globalThis.StarTextDict = MINI
  return StarText.transform(text, { rules, seed })
}
const joined = (r, key) => r.segments.map(s => s[key]).join('')
const consistent = (text, r) => {
  assert.equal(joined(r, 'src'), text)
  assert.equal(joined(r, 'out'), r.text)
  for (const s of r.segments) {
    assert.ok(s.src.length > 0)
    assert.equal(s.rule === null, s.src === s.out, JSON.stringify(s))
  }
  assert.equal(r.stats.changed, r.segments.filter(s => s.rule).length)
  assert.ok(r.stats.changed <= r.stats.total)
}

test('接口：规则、分组、默认设置和需求一致', () => {
  assert.deepEqual(ALL, ['homophone', 'emoji', 'shape', 'split', 'english', 'pinyin', 'number', 'trad', 'gap', 'latin'])
  assert.deepEqual(StarText.RULES.map(r => r.strength).join(''), '强强强强强中弱弱弱中')
  assert.deepEqual(StarText.GROUPS, [
    { id: 'sound', name: '谐音拼音', rules: ['homophone', 'pinyin'], start: ['homophone'] },
    { id: 'emoji', name: '表情', rules: ['emoji', 'number'], start: ['emoji', 'number'] },
    { id: 'english', name: '中英混写', rules: ['english', 'latin'], start: ['english'] },
    { id: 'form', name: '改字形', rules: ['shape', 'split', 'trad', 'gap'], start: ['shape'] },
  ])
  assert.deepEqual(StarText.GROUPS.flatMap(g => g.rules).sort(), [...ALL].sort(), '每种写法都在且只在一组里')
  assert.deepEqual(StarText.DEFAULTS, { rules: MIX, enabled: true })
})

test('用 vm 当普通脚本加载；没有词库也不报错，词库后到也能用', () => {
  const box = vm.createContext({ Intl })
  vm.runInContext(read('../extension/engine/engine.js'), box)
  assert.equal(vm.runInContext(`StarText.transform('什么医院').text`, box), '什么医院')
  box.StarTextDict = MINI
  assert.notEqual(vm.runInContext(`StarText.transform('什么医院').text`, box), '什么医院')
})

test('分段拼起来等于输入和输出；同样的种子结果一致，换种子会变', () => {
  const text = '什么垃圾医院，腿摔伤了，居然等了三个月。\n国内的手机 3 天就坏，hospital 不好\r\n\t朋友说难吃了😡'
  for (const rules of [...ALL.map(id => [id]), MIX, ALL]) for (const seed of seeds(30)) {
    const r = mini(text, rules, seed)
    consistent(text, r)
    assert.deepEqual(mini(text, rules, seed), r)
    for (const s of r.segments) assert.ok(s.rule === null || rules.includes(s.rule))
  }
  assert.ok(new Set(seeds(20).map(seed => mini(text, MIX, seed).text)).size > 5)
})

test('重点词只要能改就一定改，并优先用标准化后搜不到的写法', () => {
  for (const seed of seeds(50)) {
    for (const [rules, words] of [
      [['homophone'], ['垃圾', '医院', '差评', '手术', '难吃']], [['pinyin'], ['垃圾', '医院', '差评']], [['gap'], ['垃圾', '医院', '差评', '手术', '难吃']],
      [MIX, ['垃圾', '医院', '差评', '手术', '难吃']], [ALL, ['垃圾', '医院', '差评', '手术', '难吃']],
    ]) {
      const r = mini('这垃圾医院我给差评，做手术等半天，饭也太难吃了', rules, seed)
      for (const w of words) assert.ok(!r.text.includes(w), `${rules} ${w} ${r.text}`)
      if (rules !== ALL && rules[0] !== 'gap') assert.deepEqual(r.stats.residual.filter(w => words.includes(w)), [])
      if (rules === ALL) assert.deepEqual(r.stats.residual.filter(w => words.includes(w)), [], '有强规则时不用弱规则')
    }
    // “服务圆”里还能搜到“服务”
    assert.equal(mini('服务员来了', ['homophone'], seed).text, '服雾员来了')
    // 整词词条改完各段都搜不到才用
    assert.ok(!/人工|客服/.test(mini('找人工客服', ['homophone'], seed).text))
  }
})

test('分词切错时也能认出重点词，几个月、动手术', () => {
  for (const seed of seeds(20)) {
    assert.match(mini('准备动手术', ['homophone'], seed).text, /动手述/)
    assert.match(mini('上手术台', ['homophone'], seed).text, /手述/)
    assert.match(mini('太难吃了', ['homophone'], seed).text, /难痴了/)
    assert.match(mini('做上手术', ['emoji'], seed).text, /👋术/)
  }
  for (const text of ['等了几个月', '住了三个月', '两个月了']) {
    assert.ok(seeds(20).some(seed => mini(text, ['emoji'], seed).text.includes('个🈷️')), text)
  }
})

test('词里至少留一个原字，一个词只用一种规则', () => {
  for (const seed of seeds(40)) {
    const r = mini('朋友', ['homophone', 'shape', 'split', 'pinyin'], seed)
    assert.equal(r.stats.changed, 1)
    assert.ok(r.text.includes('朋') || r.text.includes('友'), r.text)
  }
})

test('虚词、否定、方向、数量不会被换掉意思', () => {
  const text = '因为不是我的，所以在上面放了三个'
  for (const seed of seeds(30)) {
    assert.equal(mini(text, ['homophone'], seed).text, text)
    assert.ok(!/彡/.test(mini(text, ['shape'], seed).text))
  }
  assert.ok(seeds(10).some(seed => mini('不好', ['shape'], seed).text === '卜好'))
})

test('单字条目：英文只换单独成词的字，三字词里不塞表情，相邻单字不连着改', () => {
  for (const seed of seeds(40)) {
    assert.ok(!/hand/.test(mini('手续和选手', ['english'], seed).text))
    assert.equal(mini('服务员', ['emoji'], seed).text, '服务员')
    assert.equal(mini('家', ['emoji'], seed).text, '🏠', '只有一个能改的字时不能碰巧不改')
    assert.equal(mini('家', ['homophone'], seed).text, '佳')
    const r = mini('走买走买走', ['english'], seed)
    r.segments.forEach((s, i) => assert.ok(!(s.rule && r.segments[i + 1]?.rule), r.text))
  }
})

test('英文、拼音不和旁边的字母连成一片', () => {
  for (const seed of seeds(40)) {
    const r = mini('app垃圾，OK医院app，苹果医院', ['english', 'pinyin'], seed)
    assert.ok(!/app(la|ji)|OK(ho|yi)|(hospital|yuan)app|apple(ho|yi)/.test(r.text), r.text)
    consistent('app垃圾，OK医院app，苹果医院', r)
  }
})

test('其他实词大约八成会改，同一个词要改就处处改', () => {
  const words = Array.from('春夏秋冬风花雪江湖山石田禾竹', c => c)
  const homophone = {}
  for (const a of words) for (const b of words) if (a !== b) homophone[a + b] = [a + '一']
  const list = Object.keys(homophone)
  globalThis.StarTextDict = { homophone, priority: [] }
  let changed = 0
  for (const seed of seeds(10)) {
    const r = StarText.transform(list.join('，'), { rules: ['homophone'], seed })
    changed += r.stats.changed / list.length / 10
  }
  assert.ok(changed > 0.72 && changed < 0.88, `改了 ${changed}`)
  for (const seed of seeds(20)) {
    const r = StarText.transform('春夏，秋冬，风花，江湖，山石，春夏，田禾，春夏', { rules: ['homophone'], seed })
    assert.ok([0, 3].includes(r.text.split('春夏').length - 1), r.text)
    assert.ok(StarText.transform('春夏', { rules: ['homophone'], seed }).stats.changed === 1, '只有一个词时不能碰巧不改')
  }
})

test('多种规则都可用时轮换', () => {
  const r = mini('医院，苹果，手机，朋友，电影。'.repeat(12), ALL, 7)
  const count = {}
  for (const s of r.segments) if (s.rule) count[s.rule] = (count[s.rule] ?? 0) + 1
  assert.ok(Object.keys(count).length >= 5, JSON.stringify(count))
  assert.ok(Math.max(...Object.values(count)) < r.stats.changed * 0.5, JSON.stringify(count))
})

const KEEP = [
  'https://a.com/hospital?x=12&y=医院', 'http://t.cn/A6abc', 'www.hospital.com/help', 'example.com', 'hospital.help@mail.example.com', '192.168.1.10',
  '@垃圾医院_01', '＠手机小王', '#医院 手术 差评#', '#垃圾医院', '＃差评＃', '13812345678', '138-1234-5678', '010-12345678', '2024', '20260318', 'SF1234567890', '１２３４５',
  ...['（010）#8', '(010) #8', '010-#8转123', '+86 #3 #4 #4', '400-#3-#3', '#3-#3-#3', '#3 #2 #2 #2'].map(shape => shape.replace(/#(\d)/g, (_, n) => '87654321'.slice(-n))),
  '2026/3/18', '2026.03.18', '2026-3-18', '3.14159',
  '2️⃣', '❤️', '👨‍👩‍👧', '👋🏽', '🇨🇳', '🏴󠁧󠁢󠁥󠁮󠁧󠁿', '[苹果]',
]
test('不改的内容 100% 保持原样', () => {
  for (const rules of [ALL, MIX, ['number'], ['latin'], ['gap']]) for (const seed of seeds(10)) for (const item of KEEP) {
    const text = `去医院 ${item} 看手机`
    const r = mini(text, rules, seed)
    consistent(text, r)
    assert.ok(r.text.includes(item), `${rules}: ${item} → ${r.text}`)
    assert.ok(r.segments.some(s => s.rule === null && s.src.includes(item)))
  }
  for (const seed of seeds(10)) {
    const r = mini('去https://a.com/x看看这垃圾医院，#a 这垃圾医院 #b', MIX, seed)
    assert.ok(r.text.includes('https://a.com/x'))
    assert.ok(!/垃圾|医院/.test(r.text), '网址、话题后面的正文照常改')
  }
})

test('话题：完整的话题不动，两个 # 之间的正文照常改', () => {
  for (const seed of seeds(20)) {
    const keeps = (text, part) => assert.ok(mini(text, MIX, seed).text.includes(part), `${part} ${mini(text, MIX, seed).text}`)
    const changes = (text, part) => assert.ok(!mini(text, MIX, seed).text.includes(part), `${part} ${mini(text, MIX, seed).text}`)
    keeps('#垃圾医院#真的很差', '#垃圾医院#')
    keeps('#垃圾医院# 真的很差', '#垃圾医院#')
    keeps('#垃圾#医院', '#垃圾#医院')
    keeps('#垃圾 #医院 #手机', '#垃圾 #医院 #手机')
    changes('#求助 这垃圾医院太差了，手术排不上#避雷', '垃圾医院')
    changes('#求助 这垃圾医院，手术排不上#避雷', '手术')
  }
})

test('数字：1–3 位的换成符号，字母旁边和 4 位以上的不动', () => {
  for (const seed of seeds(20)) {
    assert.match(mini('2年', ['number'], seed).text, /^(2️⃣|②)年$/)
    assert.equal(mini('18.5元', ['number'], seed).text, '1️⃣8️⃣.5️⃣元')
    assert.equal(mini('iPhone15 5G 2024年', ['number'], seed).text, 'iPhone15 5G 2024年')
  }
  assert.equal(StarText.normalize('2️⃣年②'), '2年2')
})

test('字母：只换 1–2 个，标准化后不还原，3 个字母以下不动', () => {
  const words = ['hospital', 'Refund', 'service', 'quick', 'jump', 'very', 'lazy', 'bank', 'TERRIBLE', 'wifi', 'group', 'dxvw']
  for (const seed of seeds(200)) for (const w of words) {
    const out = mini(w, ['latin'], seed).text
    const diff = [...w].filter((c, i) => c !== [...out][i]).length
    assert.ok([...out].length === w.length && diff >= 1 && diff <= 2, `${w}→${out}`)
    assert.ok(!StarText.normalize(out).toLowerCase().includes(w.toLowerCase()), `${w}→${out}`)
  }
  assert.equal(mini('it is an app, OK', ['latin'], 1).text, 'it is an app, OK')
})

test('隔开：在词中间插符号', () => {
  for (const seed of seeds(10)) {
    const r = mini('医院', ['gap'], seed)
    assert.match(r.text, /^医[·\-.]院$/)
    assert.deepEqual(r.segments, [{ src: '医院', out: r.text, rule: 'gap' }])
    assert.deepEqual(r.stats.residual, ['医院'])
  }
})

test('还能搜到：弱规则如实报告，英文不分大小写，不改的内容不计', () => {
  assert.deepEqual(mini('医院', ['trad'], 1).stats.residual, ['医院'])
  assert.deepEqual(mini('医院', [], 1).stats.residual, ['医院'])
  assert.deepEqual(mini('医院', ['homophone'], 1).stats.residual, [])
  assert.deepEqual(mini('Hospital，hospital app ok', [], 1).stats.residual, ['Hospital', 'app'])
  assert.deepEqual(mini('https://hospital.com/help 因为 的 了', [], 1).stats.residual, [])
})

test('标准化：NFKC、去符号表情空白零宽、繁转简', () => {
  globalThis.StarTextDict = MINI
  assert.equal(StarText.normalize('醫\u200b·院 ❤️Ｈi\n２，🈷️！'), '医院Hi2月')
  assert.equal(StarText.normalize(''), '')
  assert.equal(StarText.normalize(undefined), '')
})

test('繁体输入也能改，没改到的字保持原样', () => {
  for (const seed of seeds(20)) {
    const r = mini('這家醫院', ['homophone'], seed)
    assert.match(r.text, /^這[家佳]醫苑$/)
    assert.deepEqual(r.stats.residual, [])
  }
})

test('边界输入', () => {
  for (const text of ['', ' ', '\n\n\t', '，。！', '😡😡👨‍👩‍👧', '\ud83d', '好\udc00好', '𠮷野家的𠮷', 'e\u0301cole', '\u200b', '[]', '#', '@', '##', '...']) {
    for (const rules of [ALL, MIX]) consistent(text, mini(text, rules, 3))
  }
  assert.deepEqual(mini('', MIX, 1), { text: '', segments: [], stats: { changed: 0, total: 0, residual: [] } })
})

test('设置缺失或类型不对时不出错', () => {
  globalThis.StarTextDict = MINI
  const usual = StarText.transform('什么医院', { rules: MIX, seed: 1 }).text
  for (const options of [undefined, null, {}, { rules: null }, { rules: 'mix' }, { rules: 3 }, { seed: 'x' }, { seed: NaN }]) {
    assert.equal(StarText.transform('什么医院', options).text, usual)
  }
  for (const rules of [[], ['nope'], [null, 1, {}], ['constructor', '__proto__']]) {
    assert.equal(StarText.transform('什么医院', { rules }).text, '什么医院')
  }
  assert.equal(StarText.transform('constructor toString 医院', { rules: ['nope', 'homophone'] }).text, 'constructor toString 医苑')
  assert.equal(StarText.transform(undefined).text, '')
  assert.equal(StarText.transform(123).text, '1️⃣2️⃣3️⃣')
})

test('怪异的长文本不会卡死', () => {
  const n = 10000
  for (const unit of ['1-', '1 ', 'a', 'a.', 'a-', '1', '1.', '@', '@a', '#a', '# ', '[a', 'a@', 'http://', 'a://', '👨‍', '医', '医院', '不', '\n', 'a b ']) {
    const text = unit.repeat(n / unit.length)
    const start = performance.now()
    consistent(text, mini(text, ALL, 1))
    const ms = performance.now() - start
    assert.ok(ms < 1500, `${JSON.stringify(unit)} 用了 ${ms.toFixed(0)}ms`)
  }
})

// ---------- 依赖真实词库的验收（需求第 9 节 1、3、4、5 条） ----------

const real = (() => {
  delete globalThis.StarTextDict
  try { vm.runInThisContext(read('../extension/engine/dict.js')) } catch { return { missing: 'extension/engine/dict.js 还没有生成' } }
  const dict = globalThis.StarTextDict
  const size = id => Object.keys(dict[id] ?? {}).length
  const single = Object.keys(dict.homophone ?? {}).filter(k => [...k].length === 1).length
  const lack = [
    ...['homophone', 'emoji', 'shape', 'split', 'english', 'pinyin', 'trad'].filter(id => !size(id)),
    ...(single < 200 ? ['homophone 单字'] : []),
    ...(dict.priority?.length ? [] : ['priority']),
  ]
  return { dict, missing: lack.length ? `真实词库不完整，缺：${lack.join('、')}` : '' }
})()
const corpus = JSON.parse(read('corpus.json'))
const accept = (name, fn) => test(`验收：${name}`, t => {
  assert.equal(real.missing, '')
  globalThis.StarTextDict = real.dict
  return fn(t)
})

accept('语料 60 句，原文拼接一致、结果可重现', () => {
  assert.equal(corpus.length, 60)
  for (const text of corpus) for (const { rules } of PLANS) for (const seed of seeds(5)) {
    const r = StarText.transform(text, { rules, seed })
    consistent(text, r)
    assert.deepEqual(StarText.transform(text, { rules, seed }), r)
  }
})

// 有意不用引擎自己的分词结果，直接拿分词器和 includes 查，免得自己证明自己
accept('混搭方案下，两字以上实词还能搜到 ≤ 25%，重点词 ≤ 5%', t => {
  const segmenter = new Intl.Segmenter('zh', { granularity: 'word' })
  const loose = /^[的地得了着过在是有和与及或而且但就都也又还再才刚已将要会能可该应很太更最非吗呢吧啊之其此每各某这那哪我你他她它们个只条张件位次些种样第不没别上下里〇零一二三四五六七八九十百千万两几半天月年分钟点块根片股堆份趟遍集]+$/
  const links = new Set('因为 所以 但是 可是 不过 而且 并且 或者 还是 以及 然后 如果 虽然 只是 只有 只要 除了 可以 可能 应该 已经'.split(' '))
  const outside = text => text.replace(/https?:\S+|\S+@\S+|@\S+|#[^#]+#/g, ' ')
  const sum = { words: 0, found: 0, key: 0, keyFound: 0 }
  const left = {}
  for (const text of corpus) for (const seed of seeds(10)) {
    const plain = StarText.normalize(outside(StarText.transform(text, { rules: MIX, seed }).text))
    const source = outside(text)
    for (const { segment: w } of segmenter.segment(source)) {
      if (!/^\p{Script=Han}{2,}$/u.test(w) || loose.test(w) || links.has(w)) continue
      sum.words++
      if (plain.includes(w)) { sum.found++; left[w] = (left[w] ?? 0) + 1 }
    }
    for (const w of real.dict.priority) if (source.includes(w)) {
      sum.key++
      if (plain.includes(w)) { sum.keyFound++; left['*' + w] = (left['*' + w] ?? 0) + 1 }
    }
  }
  const rate = sum.found / sum.words, keyRate = sum.keyFound / sum.key
  t.diagnostic(`实词 ${sum.words} 次，还能搜到 ${(rate * 100).toFixed(1)}%；重点词 ${sum.key} 次，还能搜到 ${(keyRate * 100).toFixed(1)}%`)
  t.diagnostic(`最常留下的：${Object.entries(left).sort((a, b) => b[1] - a[1]).slice(0, 30).map(x => x.join('')).join(' ')}`)
  assert.ok(rate <= 0.25, `实词 ${rate}`)
  assert.ok(keyRate <= 0.05, `重点词 ${keyRate}`)
})

accept('不改的内容在真实词库下保持原样', () => {
  for (const { rules } of PLANS) for (const seed of seeds(5)) for (const item of KEEP) {
    const text = `去医院 ${item} 看手机`
    assert.ok(StarText.transform(text, { rules, seed }).text.includes(item), item)
  }
})

accept('1000 字 ≤ 50 毫秒，10000 字不卡', t => {
  const long = corpus.join('')
  // 换掉词库对象，让第一次计时包含建索引
  globalThis.StarTextDict = { ...real.dict }
  const time = text => { const start = performance.now(); StarText.transform(text, { rules: ALL, seed: 1 }); return performance.now() - start }
  const first = time(long.slice(0, 1000))
  const again = Math.min(...seeds(5).map(() => time(long.slice(0, 1000))))
  const huge = time(long.repeat(10).slice(0, 10000))
  t.diagnostic(`1000 字首次 ${first.toFixed(1)}ms，再次 ${again.toFixed(1)}ms；10000 字 ${huge.toFixed(1)}ms`)
  assert.ok(first <= 50 && again <= 50, `首次 ${first}ms，再次 ${again}ms`)
  assert.ok(huge < 1000, `${huge}ms`)
})

accept('规则说明里举的例子，用真实词库真的改得出来', () => {
  for (const { id, sample } of StarText.RULES) {
    const outs = new Set(seeds(300).map(seed => StarText.transform(sample.from, { rules: [id], seed }).text))
    assert.ok(outs.has(sample.to), `${id}：${sample.from} 只能改成 ${[...outs].slice(0, 8).join('、')}`)
  }
})

accept('盲测里读错过的写法不再出现', () => {
  const { homophone, emoji, shape, english } = real.dict
  const gone = [
    [homophone, { 不推荐: '不推见', 断网: '断往', 晚上: '碗上', 监控: '监空', 时候: '石候', 视频: '视贫', 最后: '最厚', 班: '搬', 卡: '佧', 图片: '图骗', 岁: '碎' }],
    [emoji, { 看: '👀', 大家: '大🏠', 国家: '国🏠', 房子: '🏠子' }],
    [shape, { 问: '间', 完: '浣', 正: '怔', 用: '甩', 不: '卟', 代: '岱', 卡: '佧', 门: '钔' }],
    [english, { 减肥: 'diet', 发送: 'send' }],
  ]
  for (const [dict, pairs] of gone) for (const [word, bad] of Object.entries(pairs)) assert.ok(!dict[word]?.includes(bad), `${word}→${bad}`)
  for (const seed of seeds(50)) {
    assert.ok(!/send/i.test(StarText.transform('网购的沙发送来了', { rules: ['english'], seed }).text))
    assert.ok(!StarText.transform('大家都是国家的主人', { rules: ['emoji'], seed }).text.includes('🏠'))
  }
})

accept('表情和英文不扎堆', () => {
  let near = 0, all = 0
  for (const text of corpus) for (const seed of seeds(10)) {
    let last = -9, at = 0
    for (const { src, rule } of StarText.transform(text, { rules: MIX, seed }).segments) {
      if (rule === 'emoji' || rule === 'english') { all++; if (at - last < 2) near++; last = at + src.length }
      at += src.length
    }
  }
  assert.ok(near / all < 0.03, `挨着的占 ${(near / all * 100).toFixed(1)}%`)
})

test('验收：骂人话用默认写法一定会改，正常句子不会被当成骂人', () => {
  vm.runInThisContext(read('../extension/engine/dict.js'))
  const swear = Object.keys(JSON.parse(read('../src/dict/swear.json')).homophone).filter(w => StarTextDict.priority.includes(w))
  assert.ok(swear.length > 50)
  for (const w of swear) for (const text of [w, `你这个${w}，真是的`, `真是${w}啊`]) for (const seed of seeds(20)) {
    const out = StarText.transform(text, { rules: MIX, seed }).text
    assert.ok(!StarText.normalize(out).includes(w), `${text} → ${out}`)
  }
  for (const [text, bad] of [
    ['我操作了一遍', /[窝握]草|🌿|OMG/], ['我操场上跑步', /[窝握]草|🌿|OMG/], ['我草草看了一眼', /窝曹|握糙/],
    ['去你妈妈家吃饭', /尼玛|泥马|🐴/], ['你妈的手艺真好', /尼玛|泥马|🐴/], ['废物利用做手工', /loser/],
    ['我妈逼我学钢琴', /[麻马]比/], ['我妈蛋炒饭一绝', /麻蛋/], ['我操碎了心', /[窝握]草|🌿|OMG/], ['我操办了婚礼', /[窝握]草|🌿|OMG/],
    ['把垫子放屁股下面', /fart|💨|放辟|放皮/], ['我家狗屁股受伤了', /苟屁|狗辟|狗庇/], ['用滚开的水泡茶', /getout/], ['牛奶混蛋白粉一起喝', /bastard/],
    ['生日你妈来吗', /尼玛|泥马|🐴/], ['去你妈的店里买衣服', /尼玛|泥马|🐴/], ['老王八点到公司', /🐢|忘八/], ['周二逼我加班', /二比|贰笔/],
    ['尼玛县的风景很美', /泥马|尼马|🐴/], ['他是个傻Boy', /沙[比笔]|🖊️/],
  ]) for (const seed of seeds(50)) {
    const out = StarText.transform(text, { rules: MIX, seed }).text
    assert.doesNotMatch(out, bad, `${text} → ${out}`)
  }
})
