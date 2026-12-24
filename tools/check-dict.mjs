// 校验 src/dict/*.json。有问题时列出来并以非 0 退出
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, render, readings, readSources, DICT_RULES, OUT, SRC } from './build-dict.mjs'
import '../extension/engine/engine.js'

const HAN = /^\p{Script=Han}$/u
// 标准化后能还原是这些规则的本性，不算错
const WEAK = new Set(['emoji', 'number', 'trad', 'gap'])
const SHAPE_OF = {
  homophone: [/\p{Script=Han}/u, '应含汉字'],
  emoji: [/\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20E3/u, '应含表情'],
  shape: [/^\P{Extended_Pictographic}+$/u, '不应含表情'],
  split: [/^.{2,}$/u, '应拆成两个以上的字'],
  english: [/[A-Za-z]/, '应含英文字母'],
  pinyin: [/[a-z]/, '应含拼音'],
  trad: [/\p{Script=Han}/u, '应含汉字'],
}

// 平翘舌、n/l、h/f、前后鼻音不分的地方都听得懂，算读音很近
const fold = s => s.replace(/^([zcs])h/, '$1').replace(/^n/, 'l').replace(/^h(?=u)/, 'f').replace(/^fu(?=.)/, 'f').replace(/([aei])ng$/, '$1n')
export const soundsLike = (a, b) => {
  const heard = new Set(readings(a).map(fold))
  return readings(b).some(r => heard.has(fold(r)))
}

export function check(sources, dict) {
  const problems = []
  globalThis.StarTextDict = dict
  const { normalize } = globalThis.StarText

  for (const { file, data } of sources) {
    const bad = message => problems.push(`${file}：${message}`)
    if (file === 'priority.json') {
      if (!Array.isArray(data)) { bad('应是字符串数组'); continue }
      const seen = new Set()
      for (const word of data) {
        if (typeof word !== 'string' || [...word].length < 2 || !/^\p{Script=Han}+[A-Za-z]?$/u.test(word)) bad(`重点词“${word}”应是两个以上的汉字，或汉字加一个字母`)
        else if (seen.has(word)) bad(`重点词“${word}”重复`)
        seen.add(word)
      }
      continue
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) { bad('应是对象 {规则: {原文: [候选]}}'); continue }
    for (const [id, words] of Object.entries(data)) {
      if (!DICT_RULES.includes(id)) { bad(`未知规则 ${id}`); continue }
      if (!words || typeof words !== 'object' || Array.isArray(words)) { bad(`${id} 应是对象`); continue }
      for (const [word, cands] of Object.entries(words)) {
        const at = `${id}“${word}”`
        if (!word || /[\s\p{C}]/u.test(word)) bad(`${at} 原文为空，或含空白、零宽字符`)
        if (!Array.isArray(cands) || !cands.length) { bad(`${at} 应有至少一个候选`); continue }
        if (new Set(cands).size !== cands.length) bad(`${at} 候选重复`)
        for (const cand of cands) {
          if (typeof cand !== 'string' || !cand) { bad(`${at} 候选应是非空字符串`); continue }
          const pair = `${at}→“${cand}”`
          if (cand === word) { bad(`${pair} 和原文一样`); continue }
          // 零宽连接符只允许出现在表情内部
          const rest = id === 'emoji' ? cand.replace(/(?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F])\u200D(?=\p{Extended_Pictographic})/gu, '') : cand
          if (/[\s\p{C}]/u.test(rest)) bad(`${pair} 含空白或零宽字符`)
          const [pattern, hint] = SHAPE_OF[id]
          if (!pattern.test(cand)) bad(`${pair} ${hint}`)
          if (!WEAK.has(id) && normalize(cand).includes(normalize(word))) bad(`${pair} 标准化后还能搜到原文`)
          if (id === 'homophone' && [...word].length === 1 && HAN.test(word)) {
            if (![...cand].every(c => HAN.test(c)) || [...cand].length !== 1) bad(`${pair} 单字谐音应是一个汉字`)
            else if (!soundsLike(word, cand)) bad(`${pair} 读音不近（${readings(word)} / ${readings(cand)}）`)
          }
        }
      }
    }
  }
  return problems
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let sources
  try {
    sources = readSources()
  } catch (error) {
    console.error(`词库读不出来：${error.message}`)
    process.exit(1)
  }
  // 格式有错时合并会抛异常，先报格式问题
  let dict = globalThis.StarTextDict ?? {}
  let buildError = null
  try { dict = build() } catch (error) { buildError = error }
  const problems = check(sources, dict)
  if (buildError) problems.push(`合并失败：${buildError.message}`)
  else if (!fs.existsSync(OUT) || fs.readFileSync(OUT, 'utf8') !== render(dict)) {
    problems.push(`${path.basename(OUT)} 和词库源文件不一致，先运行 npm run dict`)
  }
  if (!sources.length) console.warn(`${SRC} 里还没有词库`)
  if (problems.length) {
    console.error(problems.join('\n') + `\n共 ${problems.length} 个问题`)
    process.exit(1)
  }
  console.log(`词库没有问题：${sources.length} 个文件，${DICT_RULES.map(id => `${id} ${Object.keys(dict[id]).length}`).join('，')}，重点词 ${dict.priority.length}`)
}
