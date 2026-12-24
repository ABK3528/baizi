// 改写引擎。普通脚本：浏览器和 Node 都能加载，词库在用到时才从 globalThis.StarTextDict 读取。
;(() => {
  const rule = (id, glyph, name, example, desc, strength) => {
    const [from, to] = example.split('→')
    return { id, name, sample: { from, to }, glyph, desc, strength }
  }
  const RULES = [
    rule('homophone', '蛇', '谐音', '什么→蛇么', '换成读音一样或很近的字。', '强'),
    rule('emoji', '👋', '表情', '手→👋', '换成意思直白的表情。', '强'),
    rule('shape', '卜', '形近', '不→卜', '换成长得像的字。', '强'),
    rule('split', '女子', '拆字', '好→女子', '把左右结构的字拆成两半。', '强'),
    rule('english', 'leg', '英文', '腿→leg', '换成简单的英文词。', '强'),
    rule('pinyin', 'la', '拼音', '垃圾→la圾', '词里的一个字换成拼音。', '中'),
    rule('number', '2️⃣', '数字', '2→2️⃣', '数字换成符号。单独用时，程序容易还原。', '弱'),
    rule('trad', '國', '繁体', '国→國', '换成繁体字。单独用时，程序容易还原。', '弱'),
    rule('gap', '医·院', '隔开', '医院→医·院', '在词中间插符号。单独用时，程序容易还原。', '弱'),
    rule('latin', 'h0', '字母', 'hospital→h0spital', '英文字母换成像它的字符。', '中'),
  ]
  const IDS = RULES.map(r => r.id)
  // 弹窗里的四个开关。start 是第一次打开时勾上的几种
  const GROUPS = [
    { id: 'sound', name: '谐音拼音', rules: ['homophone', 'pinyin'], start: ['homophone'] },
    { id: 'emoji', name: '表情', rules: ['emoji', 'number'], start: ['emoji', 'number'] },
    { id: 'english', name: '中英混写', rules: ['english', 'latin'], start: ['english'] },
    { id: 'form', name: '改字形', rules: ['shape', 'split', 'trad', 'gap'], start: ['shape'] },
  ]
  const DEFAULTS = { rules: ['homophone', 'emoji', 'shape', 'english', 'number'], enabled: true }

  // 各规则被选中的机会。表情和英文太密会难读
  const WEIGHT = { homophone: 1, emoji: 0.7, shape: 0.7, split: 0.5, english: 0.5, pinyin: 0.6, trad: 0.3, gap: 0.3 }
  const CHAR_RULES = ['homophone', 'emoji', 'shape', 'split', 'english', 'pinyin', 'trad']

  // 单字虚词和代词、量词：不动
  const STOP = new Set('的地得了着过在是有和与及或而且但若如则因所以于由从自向往对把被让给为跟同比就都也又还再才刚已将要会能可该应很太更最非挺吗呢吧啊呀哦嘛哈噢喔嗯哎唉诶啦咯呗哇之其此彼某各每这那哪我你他她它您俺咱们个只条张件位次些种样第')
  // 两字以上的连词、介词、助词：不动，也不算“还能搜到”
  const STOP_WORDS = new Set(('因为 所以 但是 可是 不过 而且 并且 或者 还是 以及 然后 于是 如果 要是 虽然 即使 尽管 只是 只有 只要 除了 关于 对于 由于 为了 根据 按照 随着 而是 就是 也是 都是 '
    + '还有 也有 都有 没有 可以 可能 应该 已经 正在 曾经 的话 似的 之后 之前 以后 以前 起来 下来 出来 一下 一些 一点 有点 有些 这么 那么 一直 一样 与其 甚至 其实 反正 目的 真的 是的').split(' '))
  const NUMBER_WORD = /^第?[〇零一二三四五六七八九十百千万亿两几半数]+[个位次天年月日号点分秒块元角毛只条张件家名人层楼遍回种斤米倍岁根颗片股堆群批份项段场部台辆座栋间杯瓶碗盘包袋盒箱双对副串排页本顿趟]?$|^[一二三四五六七八九十两几半]?(?:个月|分钟)$/
  // 换掉会改变意思的字：否定、方向不用单字谐音；数量连形近、拆字也不用
  const NEGATION = new Set('不没无别未莫非勿否')
  const DIRECTION = new Set('上下左右前后里外内东南西北')
  const QUANTITY = new Set('〇零一二三四五六七八九十百千万亿两几半')

  const PRONOUN = new Set('我你他她它')
  const isFunction = c => STOP.has(c) || NEGATION.has(c) || QUANTITY.has(c)

  // 字母的替身。都不会被 NFKC 还原；左边的优先
  const LOOKALIKE = {
    a: 'аɑ', b: 'Ь', c: 'с', d: 'ԁ', e: '3е', g: 'ɡ9', h: 'һ', i: '1і', j: 'ј', k: 'κ', l: '1', m: 'м', o: '0о', p: 'р', q: 'ԛ', r: 'г', s: '5ѕ', t: 'т', u: 'υ', v: 'ν', w: 'ԝ', x: 'х', y: 'у',
    A: '4А', B: '8В', C: 'С', E: '3Е', H: 'Н', I: '1І', J: 'Ј', K: 'К', M: 'М', N: 'Ν', O: '0О', P: 'Р', S: '5Ѕ', T: 'Т', X: 'Х', Y: 'У', Z: 'Ζ',
  }

  // 第 5 节：不改的内容。各分支从左到右依次尝试，量词都有上限，避免长文本回溯
  const EMOJI = String.raw`(?:\p{Extended_Pictographic}|\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3)(?:[\uFE0F\u20E3\u{E0020}-\u{E007F}]|\p{Emoji_Modifier}|\u200D\p{Extended_Pictographic})*`
  const D = '[0-9０-９]'
  const AD = '[A-Za-z0-9０-９]'
  const PROTECTED = new RegExp([
    EMOJI,
    // 网址里的汉字路径也算网址；“https://a.com/x看看”里的“看看”不算
    String.raw`(?<![A-Za-z])[A-Za-z][A-Za-z0-9+.\-]{1,15}:\/\/(?:[!-~]|(?<=[/=_\-])\p{Script=Han}+)+`,
    String.raw`(?<![\w.+\-])[\w.+\-]{1,64}@[A-Za-z0-9\-]{1,63}(?:\.[A-Za-z0-9\-]{1,63}){1,5}`,
    String.raw`(?<![A-Za-z0-9\-])(?:[A-Za-z0-9\-]{1,63}\.){1,6}[A-Za-z]{2,24}(?![A-Za-z0-9])(?::\d{1,5})?(?:[/?#](?:[!-~]|(?<=[/=_\-])\p{Script=Han}+)*)?`,
    String.raw`(?<!\d)\d{1,3}(?:\.\d{1,3}){3}(?::\d{1,5})?(?:\/[!-~]*)?`,
    String.raw`[@＠][\p{L}\p{N}\p{M}_.·\-]{1,30}`,
    // “#话题#正文”和“#话题#话题”分不清时宁可少改：后一个 # 接的短词也算话题
    String.raw`[#＃][^#＃\s，。！？；,!?;]{1,40}[#＃](?:[\p{L}\p{N}_]{1,6}(?=[#＃\s]|$))?`,
    // 话题里有空格或句读时，后一个 # 后面不能紧跟文字，否则多半是“#话题 正文#另一个话题”
    String.raw`[#＃][^#＃\s][^#＃\n]{0,40}[^#＃\s][#＃](?![\p{L}\p{N}])`,
    String.raw`[#＃][\p{L}\p{N}\p{M}_·\-]{1,60}`,
    // 电话、订单号、日期、长小数：连同前后用横线、空格、括号等连着的数字段和字母
    String.raw`(?<!${AD})[+＋]?(?:[(（]?${D}{1,4}(?:[)）][\- ]?|[\-./ ])){0,4}${AD}*?${D}{4}${AD}*(?:(?:[\-./ ]|转)${D}+){0,3}`,
    // 每段都不到 4 位的电话：400-820-882
    String.raw`(?<!${AD})${D}{2,4}(?:[\- ]${D}{2,4}){2,5}(?!${AD})`,
    String.raw`\[[\p{L}\p{N}]{1,6}\]`,
  ].join('|'), 'gu')

  const segmenter = new Intl.Segmenter('zh', { granularity: 'word' })
  const HAN = /^\p{Script=Han}+$/u
  const LATIN = /[A-Za-z]/

  // ---------- 词库索引 ----------

  let index = null
  function load() {
    const dict = globalThis.StarTextDict ?? {}
    if (index?.dict === dict) return index
    const rules = {}
    const words = new Set()
    const chars = new Set()
    let maxLen = 2
    for (const id of CHAR_RULES) {
      rules[id] = new Map(Object.entries(dict[id] ?? {}))
      for (const word of rules[id].keys()) {
        for (const c of word) chars.add(c)
        if ([...word].length > 1) words.add(word)
      }
    }
    const priority = new Set(dict.priority ?? [])
    for (const word of priority) {
      words.add(word)
      for (const c of word) chars.add(c)
    }
    for (const word of words) maxLen = Math.max(maxLen, word.length)
    const t2s = new Map()
    const flat = [...(dict.t2s ?? '')]
    for (let i = 0; i + 1 < flat.length; i += 2) t2s.set(flat[i], flat[i + 1])
    index = { dict, rules, words, chars, priority, maxLen, t2s, cands: new Map(), contained: new Map(), phrase: new Map() }
    return index
  }

  const toSimplified = (text, t2s) => {
    let out = ''
    for (const c of text) out += t2s.get(c) ?? c
    return out
  }

  /** 模拟程序的标准化：NFKC，去掉符号、表情、空白、零宽字符，繁转简 */
  function normalize(text) {
    return toSimplified(String(text ?? '').normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ''), load().t2s)
  }

  // ---------- 分词 ----------

  /**
   * 在分词器的边界上，把词库和重点词表里的词并回来（差|评→差评）。
   * 词条要盖住完整的一个或几个分词；重点词只要一头对齐就行，因为分词器会切错（动手|术、难|吃了）。
   * 从右往左动态规划，取得分最高的切法。
   */
  function tokenize(text, ix, skipWord) {
    const n = text.length
    const edge = new Uint8Array(n + 1)
    edge[n] = 1
    for (const s of segmenter.segment(text)) edge[s.index] = 1
    for (const m of text.matchAll(/[一二三四五六七八九十两几半数]个(?=月)/g)) edge[m.index + 2] = 1

    // 分词器会把“等了、我的”当成一个词
    for (const m of text.matchAll(/(?<=[\p{Script=Han}])[了的]/gu)) {
      const i = m.index
      const word = text.slice(i - 1, i + 1)
      if (edge[i - 1] && edge[i + 1] && !ix.words.has(word) && !STOP_WORDS.has(word)) edge[i] = 1
    }
    // “就把、都要、了三、也不、我去”不是词，拆开
    for (let i = 0; i + 2 <= n; i++) {
      if (!edge[i] || edge[i + 1] || !edge[i + 2]) continue
      const word = text.slice(i, i + 2)
      const loose = isFunction(word[0]) && isFunction(word[1]) || PRONOUN.has(word[0])
      if (loose && !ix.words.has(word) && !STOP_WORDS.has(word) && !NUMBER_WORD.test(word)) edge[i + 1] = 1
    }

    const score = new Float64Array(n + 1)
    const next = new Int32Array(n + 1)
    let tokenEnd = n
    for (let i = n - 1; i >= 0; i--) {
      if (edge[i + 1]) tokenEnd = i + 1
      let best = -Infinity
      const take = (end, s) => { if (s + score[end] > best) { best = s + score[end]; next[i] = end } }
      take(tokenEnd, edge[i] ? tokenEnd - i - 1 : 0)
      const limit = Math.min(n, i + ix.maxLen)
      for (let end = i + 2; end <= limit; end++) {
        const aligned = edge[i] + edge[end]
        if (!aligned) continue
        const word = text.slice(i, end)
        if (word === skipWord || !ix.words.has(word)) continue
        const important = ix.priority.has(word)
        if (aligned === 2 || important) take(end, end - i - 1 + (important ? 0.5 : 0))
      }
      // 重点词从分词中间开始时，允许把前半截单独切出来
      if (edge[i]) for (let mid = i + 1; mid < tokenEnd; mid++) {
        if (next[mid] > tokenEnd) take(mid, 0)
      }
      score[i] = best
    }
    const out = []
    for (let i = 0; i < n; i = next[i]) out.push(text.slice(i, next[i]))
    return out
  }

  /** “强制消费”这类能完全拆成多字词的词条：拆开的几段；拆不开返回 null */
  function phraseParts(word, ix) {
    if (word.length < 4) return null
    if (!ix.phrase.has(word)) {
      const parts = tokenize(word, ix, word)
      ix.phrase.set(word, parts.length > 1 && parts.every(p => p.length > 1) ? parts : null)
    }
    return ix.phrase.get(word)
  }

  /** 词里包含的重点词（含它自己） */
  function contained(word, ix) {
    let list = ix.contained.get(word)
    if (!list) {
      list = []
      for (let i = 0; i < word.length; i++) for (let j = i + 2; j <= word.length; j++) {
        if (ix.priority.has(word.slice(i, j))) list.push(word.slice(i, j))
      }
      ix.contained.set(word, list)
    }
    return list
  }

  // ---------- 候选 ----------

  const allowed = (id, c) => !(id === 'homophone' && (NEGATION.has(c) || DIRECTION.has(c) || QUANTITY.has(c)))
    && !((id === 'shape' || id === 'split') && QUANTITY.has(c))

  /** 一个中文词在各规则下的写法：[{rule, outs:[{out, left}], entry}]，left 是改完还能搜到的重点词数 */
  function candidates(word, id, ix) {
    const cacheKey = id + word
    const hit = ix.cands.get(cacheKey)
    if (hit !== undefined) return hit
    const chars = [...word]
    const watch = [...new Set([...contained(word, ix), word])]
    const outs = new Map()
    const add = out => {
      if (out === word || outs.has(out)) return
      const plain = normalize(out)
      outs.set(out, chars.length > 1 ? watch.filter(w => plain.includes(w)).length : 0)
    }
    let entry = false
    if (id === 'gap') {
      for (let i = 1; i < chars.length; i++) for (const mark of '·-.') add(chars.slice(0, i).join('') + mark + chars.slice(i).join(''))
    } else {
      const dict = ix.rules[id]
      const single = chars.length === 1
      if (!single) for (const out of dict.get(word) ?? []) add(out)
      const leaky = Math.min(...outs.values()) > 0
      entry = single || (outs.size > 0 && !leaky)
      // 单字条目：表情只进两字词，英文只换单独成词的字，拼音只换词里的字
      const useChars = single ? id !== 'pinyin' : id === 'emoji' ? chars.length === 2 : id !== 'english'
      if (useChars && (!outs.size || leaky)) chars.forEach((c, i) => {
        // 词尾的“家”多半指人（庄家、专家），换成房子会看错；回家、搬家另有整词条目
        if (!allowed(id, c) || (id === 'emoji' && c === '家' && i > 0)) return
        for (const o of dict.get(c) ?? []) {
          const out = chars.with(i, o).join('')
          // 换完成了另一个常用词，读者会当真
          if (single || !ix.words.has(out)) add(out)
        }
      })
    }
    const result = outs.size ? { rule: id, entry, outs: [...outs].map(([out, left]) => ({ out, left })) } : null
    ix.cands.set(cacheKey, result)
    return result
  }

  // ---------- 改写 ----------

  function prng(seed) {
    let a = seed | 0
    return () => {
      a = (a + 0x6d2b79f5) | 0
      let t = Math.imul(a ^ (a >>> 15), 1 | a)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
  }

  const pick = (list, random) => list[Math.floor(random() * list.length)]

  function pickWeighted(list, weightOf, random) {
    const weights = list.map(weightOf)
    let r = random() * weights.reduce((a, b) => a + b, 0)
    for (let i = 0; i < list.length; i++) if ((r -= weights[i]) < 0) return list[i]
    return list.at(-1)
  }

  /** 切成单元：{src, key, kind}。key 是查词库用的简体，kind 是 han / latin / digit / null */
  function units(text, ix) {
    const out = []
    const push = (src, kind = null, key = src) => out.push({ src, key, kind })
    const plain = part => {
      // 繁体输入也按简体查词库；词库本来就收的字（如“乾”）不动
      let key = ''
      for (const c of part) {
        const s = ix.chars.has(c) ? c : ix.t2s.get(c) ?? c
        key += s.length === c.length ? s : c
      }
      let at = 0
      const put = word => {
        const src = part.slice(at, at += word.length)
        if (/\p{Script=Han}/u.test(word)) push(src, HAN.test(word) || ix.words.has(word) ? 'han' : null, word)
        else if (/^[A-Za-z]+$/.test(word)) push(src, 'latin')
        else if (/^\d{1,3}(?:[.:,]\d{1,3})*$/.test(word)) push(src, 'digit')
        else push(src)
      }
      for (const token of tokenize(key, ix)) (phraseParts(token, ix) ?? [token]).forEach(put)
    }
    let last = 0
    for (const m of text.matchAll(PROTECTED)) {
      if (m[0][0] === '[' && contained(m[0].slice(1, -1), ix).length) continue
      if (m.index > last) plain(text.slice(last, m.index))
      push(m[0])
      last = m.index + m[0].length
    }
    if (last < text.length) plain(text.slice(last))
    return out
  }

  function disguiseLatin(word, random) {
    const chars = [...word]
    // 首字母留着，认得更快；整个词都没有可换的字母时才动它
    let spots = chars.keys().filter(i => i > 0 && LOOKALIKE[chars[i]]).toArray()
    if (!spots.length && LOOKALIKE[chars[0]]) spots = [0]
    const count = word.length >= 9 ? 2 : 1
    // 数字替身比外文字母显眼，也不依赖字体，先用它
    const visible = spots.filter(i => /\d/.test(LOOKALIKE[chars[i]]))
    for (let k = 0; k < count && spots.length; k++) {
      const pool = k === 0 && visible.length ? visible : spots
      const i = pick(pool, random)
      chars[i] = random() < 0.75 ? LOOKALIKE[chars[i]][0] : pick([...LOOKALIKE[chars[i]]], random)
      spots = spots.filter(x => Math.abs(x - i) > 1)
    }
    return chars.join('')
  }

  const CIRCLED = [...'①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳']
  function disguiseDigits(src, random) {
    const n = Number(src)
    if (/^\d+$/.test(src) && src[0] !== '0' && n <= 20 && random() < 0.25) return CIRCLED[n - 1]
    return src.replace(/\d/g, '$&\uFE0F\u20E3')
  }

  /** 去掉改写前后相同的头尾，只留真正改了的字 */
  function trim(src, out) {
    const a = [...src], b = [...out]
    let head = 0, tail = 0
    while (head < a.length - 1 && head < b.length - 1 && a[head] === b[head]) head++
    while (tail < a.length - head - 1 && tail < b.length - head - 1 && a.at(-1 - tail) === b.at(-1 - tail)) tail++
    return [head, tail, a, b]
  }

  function transform(text, options) {
    text = String(text ?? '')
    const ix = load()
    const asked = options?.rules
    const rules = Array.isArray(asked) ? IDS.filter(id => asked.includes(id)) : DEFAULTS.rules
    const random = prng(Number.isFinite(options?.seed) ? options.seed : 1)
    const on = new Set(rules)
    const wordRules = rules.filter(id => id in WEIGHT)

    const list = units(text, ix)
    const isStop = u => STOP.has(u.key) || (!ix.priority.has(u.key) && (STOP_WORDS.has(u.key) || NUMBER_WORD.test(u.key)))

    // 第一遍：每个单元有哪些写法
    for (const u of list) {
      if (u.kind === 'han') {
        u.multi = [...u.key].length > 1
        // 单个的“两、三”可以换成表情或英文，意思不变；多字的数量词不动
        u.word = !isStop(u) || (!u.multi && QUANTITY.has(u.key))
        if (!u.word) continue
        u.must = contained(u.key, ix).length > 0
        u.options = wordRules.filter(id => u.multi || id !== 'gap').map(id => candidates(u.key, id, ix)).filter(Boolean)
      } else if (u.kind === 'latin') {
        u.word = u.src.length >= 3
        u.multi = true
        u.options = on.has('latin') && u.src.length > 3 && [...u.src].some(c => LOOKALIKE[c]) ? [{ rule: 'latin' }] : []
      } else if (u.kind === 'digit') {
        u.word = u.must = true
        u.options = on.has('number') ? [{ rule: 'number' }] : []
      }
    }

    // 约八成实词会改。没有写法的词已经占了留下的名额，其余的才随机留；同一个词要改就处处改，否则程序仍能搜到
    const optional = new Map()
    for (const u of list) if (u.word && u.multi && !u.must) optional.set(u.key, u.options.length > 0)
    const able = [...optional].filter(x => x[1]).map(x => x[0])
    const skipRate = able.length ? Math.max(0, 0.23 * optional.size - (optional.size - able.length)) / able.length : 0
    const skip = new Set()
    // 用累加代替逐个掷骰子：短句不会碰巧一个字都不改
    let debt = random() * 0.6
    for (const key of able) {
      debt += skipRate * (0.6 + 0.8 * random())
      if (debt >= 1) { debt -= 1; skip.add(key) }
    }

    // 第二遍：选写法
    const used = {}
    let lastRule = null
    let foreignAt = -9
    let output = ''
    let changed = 0
    const segments = []
    const keep = src => {
      const prev = segments.at(-1)
      if (prev && prev.rule === null) { prev.src += src; prev.out += src } else segments.push({ src, out: src, rule: null })
      output += src
    }
    const replace = (src, out, id) => {
      segments.push({ src, out, rule: id })
      output += out
      used[id] = (used[id] ?? 0) + 1
      lastRule = id
      if (id === 'emoji' || id === 'english') foreignAt = output.length
      changed++
    }
    // 轮换：用得越多机会越小，刚用过的再减
    // 单字条目拼出来的写法没有整词条目好认，两字词里的单字表情尤其如此
    const ruleWeight = o => WEIGHT[o.rule] * (o.entry ? 1 : o.rule === 'emoji' ? 0.3 : 0.6)
      / (1 + (used[o.rule] ?? 0)) ** 1.2 * (o.rule === lastRule ? 0.4 : 1) * (isForeign(o) && crowded() ? 0.1 : 1)
    // 前面刚输出过字母，再接字母会连成一片
    // 表情、英文刚出现过，中间没隔两个字：再接一个就成了看不懂的一串
    const crowded = () => output.length - foreignAt < 2
    const isForeign = o => o.rule === 'emoji' || o.rule === 'english'
    const touches = x => LATIN.test(x.out[0]) && LATIN.test(output.at(-1) ?? '')
    const narrow = (pool, test) => {
      const kept = pool.map(o => ({ ...o, outs: o.outs.filter(test) })).filter(o => o.outs.length)
      return kept.length ? kept : pool
    }

    const rewriteHan = (src, key, options, must, nextChar) => {
      const least = Math.min(...options.flatMap(o => o.outs.map(x => x.left)))
      // 普通词偶尔也用标准化后能还原的写法，否则规则全开时见不到繁体和隔开
      let pool = must || random() < 0.8 ? narrow(options, x => x.left === least) : options
      pool = narrow(pool, x => !touches(x))
      const chosen = pickWeighted(pool, ruleWeight, random)
      let out = pick(chosen.outs, random).out
      // 繁体原文：没改到的字保持用户原来的写法
      if (src !== key) {
        const a = [...src], k = [...key], o = [...out]
        if (o.length === k.length) out = o.map((c, i) => (c === k[i] ? a[i] : c)).join('')
      }
      if (out === src) return keep(src)
      if (chosen.rule === 'gap') return replace(src, out, 'gap')
      const [head, tail, a, b] = trim(src, out)
      let mid = b.slice(head, b.length - tail).join('')
      if (LATIN.test(mid[0]) && LATIN.test(head ? b[head - 1] : output.at(-1) ?? '')) mid = ' ' + mid
      if (LATIN.test(mid.at(-1)) && LATIN.test(tail ? b[b.length - tail] : nextChar ?? '')) mid += ' '
      if (head) keep(a.slice(0, head).join(''))
      replace(a.slice(head, a.length - tail).join(''), mid, chosen.rule)
      if (tail) keep(a.slice(a.length - tail).join(''))
    }

    let prevSingle = false
    // 紧挨着连续改了几个词；连成一长串时读者没有上下文可猜
    let run = 0
    let credit = 0.8 + 0.2 * random()
    for (let i = 0; i < list.length; i++) {
      const u = list[i]
      const before = changed
      const doubled = u.kind === 'han' && !u.multi && (u.key === list[i - 1]?.key || u.key === list[i + 1]?.key)
      if (doubled || (run >= 3 && u.kind === 'han' && !u.must) || !u.word || !u.options.length || skip.has(u.key)) { keep(u.src); prevSingle = false; run = 0; continue }
      if (u.kind === 'latin') replace(u.src, disguiseLatin(u.src, random), 'latin')
      else if (u.kind === 'digit') replace(u.src, disguiseDigits(u.src, random), 'number')
      else if (u.multi) {
        const phrase = findPhrase(list, i, wordRules, ix)
        if (phrase) {
          rewriteHan(phrase.src, phrase.key, phrase.options, true, list[phrase.end]?.src[0])
          i = phrase.end - 1
        } else rewriteHan(u.src, u.key, u.options, u.must, list[i + 1]?.src[0])
      } else {
        // 单字没有上下文，只有换成表情、英文才好猜，别的少用；连着的单字词隔一个改一个
        const clear = u.key === '不' || (u.options.some(isForeign) && !crowded())
        if (!prevSingle) credit += (clear ? 0.8 : 0.4) * (0.6 + 0.8 * random())
        const go = !prevSingle && credit >= 1 && !(u.key === '不' && run > 0)
        if (go) {
          credit -= 1
          rewriteHan(u.src, u.key, u.options, false, list[i + 1]?.src[0])
        } else keep(u.src)
        prevSingle = go
        run = go ? run + 1 : 0
        continue
      }
      prevSingle = false
      run = changed > before ? run + 1 : 0
    }

    const plain = normalize(output).toLowerCase()
    const residual = new Map()
    for (const u of list) {
      if (!u.word || !u.multi) continue
      const key = normalize(u.src).toLowerCase()
      if (!residual.has(key) && plain.includes(key)) residual.set(key, u.src)
    }
    return {
      text: output,
      segments,
      stats: { changed, total: list.filter(u => u.word).length, residual: [...residual.values()] },
    }
  }

  /** 从第 i 个单元起，有没有盖住几个单元的整词词条，且改完各段都搜不到 */
  function findPhrase(list, i, rules, ix) {
    let key = list[i].key, src = list[i].src
    let found = null
    for (let end = i + 1; end < list.length && list[end].kind === 'han'; end++) {
      key += list[end].key
      src += list[end].src
      if (key.length > ix.maxLen) break
      if (!ix.words.has(key)) continue
      const parts = list.slice(i, end + 1).filter(u => u.multi).map(u => u.key)
      const options = rules.filter(id => id !== 'gap').map(id => {
        const outs = (ix.rules[id].get(key) ?? []).filter(out => {
          const plain = normalize(out)
          return !parts.some(p => plain.includes(p))
        })
        return outs.length ? { rule: id, entry: true, outs: outs.map(out => ({ out, left: 0 })) } : null
      }).filter(Boolean)
      if (options.length) found = { key, src, options, end: end + 1 }
    }
    return found
  }

  globalThis.StarText = { RULES, GROUPS, DEFAULTS, transform, normalize }
})()
