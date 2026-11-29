/**
 * 报错文案的量表（离线，不联网）。
 *
 * 为什么要有这个文件：闸门报错曾经长成一句话 264 字——结论、四五种改法、还有
 * 「别每天勾 force 绕闸门」这种教导，全用「｜」串在一起。人和模型看到的应该是
 * 一句事实（哪个数、多少、哪一层定的），改法最多两条，剩下的规矩在工具描述里。
 * 所以这里把「短」变成可执行的约束，而不是靠下次手抖时想起来。
 *
 * 口径：
 *   结论（fail 第 1 参）≤ 48 字；带「\n」明细清单的只量第一行——证据不算啰嗦。
 *   下一步（fail 第 2 参）≤ 64 字；三目分支按最长那条量。
 *   `${…}` 里塞的是变量，按 4 字算（真实数值多半更短）。
 */
import { readFileSync } from 'node:fs'

const LIMIT_MSG = 48
const LIMIT_HINT = 64
// 说教与猜测的语气，一次都不该出现在报错里：闸门只陈述事实。
const BANNED = ['先分清是哪一种', '别老勾', '别每天勾', '线上事故', '多半是', '十有八九', '就是要', '干脆', '通常该', '就够了']

const chars = s => Array.from(stripExpr(s).replace(/\s+/g, ' ').trim()).length
/**
 * 只量"人写的字"：${…} 里塞的是变量（真实值多半比占位短），反引号与引号本身不算字。
 * 必须按配对删，`${a}${b}` 与 `${o['k']}` 都出现过，按非配对删会把后半个 ${… 当字计数，
 * 于是每条带出处的报错都虚高十几个字，量表就成了噪音。
 */
function stripExpr(input) {
  let out = ''
  let depth = 0
  for (let i = 0; i < input.length; i++) {
    if (input.startsWith('${', i)) { depth++; i++; continue }
    if (depth > 0) {
      if (input[i] === '{') depth++
      else if (input[i] === '}') depth--
      continue
    }
    if (input[i] === '`' || input[i] === "'" || input[i] === '"') continue
    out += input[i]
  }
  return out
}
/** 三目与换行都当成"另起一条文案"，量最长的那条；「明细：」开头的是证据清单，只量第一行。 */
function longestBranch(text) {
  const flat = text.replace(/\\\n/g, '\n')
  if (stripExpr(flat).replace(/\s+/g, '').startsWith('明细：')) return chars(flat.split('\n')[0])
  return flat.split(/\s*\?\s*|:\s*|\n/).reduce((max, part) => Math.max(max, chars(part)), 0)
}

/** 把每个 fail(...) 的实参按顶层逗号切开（括号、引号内不算）。 */
function calls(source, name) {
  const found = []
  let i = 0
  for (;;) {
    const at = source.indexOf(`${name}(`, i)
    if (at < 0) break
    i = at + name.length + 1
    if (/(function\s|const\s|=\s*)$/.test(source.slice(Math.max(0, at - 20), at))) continue
    let depth = 1
    let quote = ''
    const args = ['']
    for (let j = at + name.length + 1; j < source.length && depth > 0; j++) {
      const c = source[j]
      if (quote !== '') {
        if (c === '\\') { args[args.length - 1] += c + source[j + 1]; j++; continue }
        if (c === quote) quote = ''
        args[args.length - 1] += c
        continue
      }
      if (c === '"' || c === "'" || c === '`') { quote = c; args[args.length - 1] += c; continue }
      if (c === '(' || c === '[' || c === '{') depth++
      if (c === ')' || c === ']' || c === '}') { depth--; if (depth === 0) break }
      if (c === ',' && depth === 1) { args.push(''); continue }
      args[args.length - 1] += c
    }
    found.push({ line: source.slice(0, at).split('\n').length, args })
  }
  return found
}

const problems = []
const src = readFileSync(new URL('../src/tools.js', import.meta.url), 'utf8')
const rows = calls(src, 'fail')
for (const { line, args } of rows) {
  const [msg = '', hint = '', code = ''] = args.map(a => a.trim())
  if (msg === '') problems.push(`${line}: fail() 没有结论`)
  // 结论带「\n」= 后面跟的是明细清单，只量第一行。
  const msgLen = chars(String(msg).split('\\n')[0])
  const hintLen = longestBranch(hint)
  if (msgLen > LIMIT_MSG) problems.push(`${line}: 结论 ${msgLen} 字（上限 ${LIMIT_MSG}）→ ${String(msg).replace(/\s+/g, ' ').slice(0, 40)}`)
  if (hintLen > LIMIT_HINT) problems.push(`${line}: 下一步 ${hintLen} 字（上限 ${LIMIT_HINT}）→ ${String(hint).replace(/\s+/g, ' ').slice(0, 40)}`)
  if (/｜/.test(msg) || /｜/.test(hint)) problems.push(`${line}: 报错文案里不许再用「｜」拼接，分结论与下一步两段`)
  for (const word of BANNED) {
    if (msg.includes(word) || hint.includes(word)) problems.push(`${line}: 报错里有评价/猜测语气「${word}」，闸门只陈述事实`)
  }
  if (code === '') problems.push(`${line}: 没有错误码（第 3 参），面板与台账没法按闸门分类`)
}

// 客户端不许再把 hint 拼回一行：那样第二行样式就白做了。
const client = readFileSync(new URL('../src/client.js', import.meta.url), 'utf8')
if (client.includes('｜${cause.hint}')) problems.push('client.js: 又把 hint 用「｜」拼回一行，应该走 alert.hint 单独一行')
if (!client.includes('gzh-alert-hint')) problems.push('client.js: 少了 .gzh-alert-hint，下一步没有单独一行显示')

const coded = rows.filter(r => String(r.args[2] ?? '').trim() !== '').length
console.log(`报错文案量表：${rows.length} 处 fail()，${coded} 处带错误码；上限 结论 ${LIMIT_MSG} / 下一步 ${LIMIT_HINT}`)
if (problems.length > 0) {
  for (const row of problems) console.log(`  ✗ ${row}`)
  console.log(`共 ${problems.length} 条超标`)
  process.exit(1)
}
console.log('✓ 全部在预算内')
