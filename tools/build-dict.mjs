// 合并 src/dict/*.json，补上自动生成的拼音、繁体规则和繁→简表，输出 extension/engine/dict.js
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { pinyin } from 'pinyin-pro'
import ST from '../node_modules/opencc-js/dist/esm-lib/dict/STCharacters.js'
import TS from '../node_modules/opencc-js/dist/esm-lib/dict/TSCharacters.js'
import STP from '../node_modules/opencc-js/dist/esm-lib/dict/STPhrases.js'
import TW from '../node_modules/opencc-js/dist/esm-lib/dict/TWVariantsRev.js'
import HK from '../node_modules/opencc-js/dist/esm-lib/dict/HKVariantsRev.js'

export const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
export const SRC = path.join(ROOT, 'src/dict')
export const OUT = path.join(ROOT, 'extension/engine/dict.js')
export const DICT_RULES = ['homophone', 'emoji', 'shape', 'split', 'english', 'pinyin', 'trad']

const pairs = s => s.split('|').map(x => x.split(' '))
const byCode = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
const isHan = c => /^\p{Script=Han}$/u.test(c)

/** 汉字的全部读音，无声调，ü 写 v */
export const readings = c => [...new Set(pinyin(c, { multiple: true, type: 'array', toneType: 'none', v: true }))]

// GB2312 汉字；一级字（按常用程度收的 3755 个）当常用字表
function gb2312() {
  const decoder = new TextDecoder('gb2312')
  const common = new Set(), all = new Set()
  for (let a = 0xb0; a <= 0xf7; a++) for (let b = 0xa1; b <= 0xfe; b++) {
    const c = decoder.decode(new Uint8Array([a, b]))
    if (!isHan(c)) continue
    all.add(c)
    if (a <= 0xd7) common.add(c)
  }
  return { common, all }
}

export function readSources(dir = SRC) {
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort(byCode) : []
  return files.map(file => ({ file, data: JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')) }))
}

function buildT2S(all) {
  const map = new Map(pairs(TS).filter(([t, s]) => t !== s))
  const simplified = new Set([...pairs(ST).map(x => x[0]), ...all])
  const add = (t, s) => { if (t !== s && !map.has(t) && !simplified.has(t)) map.set(t, s) }
  for (const [s, t] of pairs(ST)) add(t, s)
  for (const [v, t] of [...pairs(TW), ...pairs(HK)]) add(v, map.get(t) ?? t)
  // 个别条目的结果本身还是繁体，一次映射到底
  for (const [t, s] of map) if (map.has(s) && map.get(s) !== t) map.set(t, map.get(s))
  return map
}

function buildTrad(common, t2s) {
  // OpenCC 的标准字形有些很少见（爲、羣、牀），换成台湾通行的写法（為、群、床）
  const usual = new Map(pairs(TW).map(([v, t]) => [t, v]))
  // 词组里对应过不同繁体的字（发→發/髮、后→後/后）有歧义，不收
  const seen = new Map()
  const see = (s, t) => (seen.get(s) ?? seen.set(s, new Set()).get(s)).add(t)
  for (const [s, t] of pairs(ST)) see(s, t)
  for (const [s, t] of pairs(STP)) {
    const a = [...s], b = [...t]
    if (a.length === b.length) a.forEach((c, i) => see(c, b[i]))
  }
  const out = {}
  for (const c of common) {
    const [first, ...rest] = seen.get(c) ?? []
    const t = usual.get(first) ?? first
    if (t && !rest.length && t !== c && t.length === 1 && t2s.get(t) === c) out[c] = [t]
  }
  return out
}

function buildPinyin(common) {
  const out = {}
  for (const c of common) {
    const r = readings(c)
    if (r.length === 1 && /^[a-z]+$/.test(r[0])) out[c] = r
  }
  return out
}

export function build(dir = SRC) {
  const rules = Object.fromEntries(DICT_RULES.map(id => [id, {}]))
  let priority = []
  for (const { file, data } of readSources(dir)) {
    if (file === 'priority.json') { priority = [...new Set(data)]; continue }
    for (const [id, words] of Object.entries(data)) {
      for (const [word, cands] of Object.entries(words)) {
        rules[id] ??= {}
        rules[id][word] = [...new Set([...(rules[id][word] ?? []), ...cands])]
      }
    }
  }
  const { common, all } = gb2312()
  for (const id of DICT_RULES) for (const word of Object.keys(rules[id])) for (const c of word) if (isHan(c)) common.add(c)
  const t2s = buildT2S(all)
  rules.pinyin = { ...buildPinyin(common), ...rules.pinyin }
  rules.trad = { ...buildTrad(common, t2s), ...rules.trad }

  const dict = {}
  for (const [id, words] of Object.entries(rules)) {
    dict[id] = Object.fromEntries(Object.entries(words).sort((a, b) => byCode(a[0], b[0])))
  }
  dict.priority = priority
  // “繁简繁简……”连写，比对象省一半体积
  dict.t2s = [...t2s].sort((a, b) => byCode(a[0], b[0])).flat().join('')
  return dict
}

export function render(dict) {
  const body = Object.entries(dict).map(([k, v]) => `${JSON.stringify(k)}:${JSON.stringify(v)}`).join(',\n')
  return `// 由 tools/build-dict.mjs 生成，不要手改\nglobalThis.StarTextDict = {\n${body}\n};\n`
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const dict = build()
  const text = render(dict)
  fs.mkdirSync(path.dirname(OUT), { recursive: true })
  fs.writeFileSync(OUT, text)
  for (const id of DICT_RULES) console.log(`${id}\t${Object.keys(dict[id]).length} 条`)
  console.log(`priority\t${dict.priority.length} 个\nt2s\t${[...dict.t2s].length / 2} 对`)
  console.log(`${path.relative(ROOT, OUT)}\t${(Buffer.byteLength(text) / 1024).toFixed(0)} KB`)
  const empty = DICT_RULES.filter(id => !Object.keys(dict[id]).length)
  if (empty.length) console.warn(`还没有词条的规则：${empty.join('、')}`)
}
