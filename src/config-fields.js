/**
 * 全局配置参数的唯一字段表。
 *
 * 为什么单独开一个文件（而不是留在 host.js 的 Schema 字面量里）：这张表要同时喂三处——
 *   1. host.js：拼出宿主设置页用的 `Config` schema（字段、默认值、范围、说明只写一遍）；
 *   2. routes.js → 面板：渲染输入框、范围提示、「留空 = 恢复默认」的口径，前端一个数字都不抄；
 *   3. tests/smoke.mjs：离线断言（host.js 在无宿主环境里 import 不动 schemastery）。
 *
 * volatile 的分界线是有意划的：
 *   - 普通字段声明 `.volatile()`，存完就地生效、不重启插件（读值走 host.js 的 readValue）；
 *   - `dataDir` / `mediaDeskDir` 标了 `restart: true`，**故意不 volatile**：store/desk 是在
 *     apply 时就建好的，volatile 改了只会「配置里变了、目录没换」；声明成普通字段，
 *     宿主存完会重启本插件，目录才真的换过去。
 *
 * @module dsh-gzh-publisher/config-fields
 */
import { migrateSkinKey } from './layout.js'
import { STICKER_RULE_BY_KEY, DEFAULT_STICKER_RULES, normalizeStickerRules } from './sticker.js'

/** 路径类字段的长度天花板：超过这个数的多半是粘错了整段日志。 */
const PATH_MAX = 400

/**
 * 字段定义。type 决定面板用什么控件：
 * boolean → 勾选；number → 带 min/max/step 的数字框；account/skin → 下拉（选项由 routes 现给）；
 * text → 单行文本（path 类再套等宽字体）。
 * @type {Array<object>}
 */
export const CONFIG_FIELDS = [
  {
    key: 'enabled', group: 'run', label: '启用本插件', type: 'boolean', default: true,
    description: '是否启用本插件。关闭后 gzh_* 工具全部拒绝执行（不会推任何东西）。',
    hint: '关掉后工具一律拒绝；面板仍能看到台账与文件位置，再打开就是原来的号',
  },
  {
    key: 'defaultAccount', group: 'run', label: '默认账号', type: 'account', default: '',
    description: '默认公众号账号 key（gzh_account_list 可查）。调用工具时不带 account 就用它；留空表示必须显式指定，防串号。',
    hint: '留空 = 每次都必须显式指定账号（防串号）',
  },
  {
    key: 'defaultLayout', group: 'run', label: '默认皮肤', type: 'skin', default: 'teal',
    description: '账号没配 layout 时用的排版皮肤 key。内置：teal｜sage｜redwhite｜graphite；自己新建的皮肤填它的 key（面板「设置 → 皮肤」或 gzh_skin_list 可查）。',
    hint: '账号没单独选皮肤时用它',
  },
  {
    key: 'mediaDeskDir', group: 'run', label: '工作台目录', type: 'text', path: true, default: '', restart: true,
    description: '自媒体工作台数据目录，留空 = ~/.dsh/media-desk。只在换机器或改过 DSH_HOME 时才需要填。',
    hint: '留空 = ~/.dsh/media-desk；改它会让插件重新加载',
  },
  {
    key: 'dataDir', group: 'run', label: '数据目录', type: 'text', path: true, default: '', restart: true,
    description: '插件自己的数据目录（账号表、推送台账、渲染产物），留空 = ~/.dsh/gzh-publisher。',
    hint: '留空 = ~/.dsh/gzh-publisher；改它会让插件重新加载',
  },
  {
    key: 'autoDigest', group: 'run', label: '自动摘要', type: 'boolean', default: true,
    description: '账号和调用都没给摘要时，自动摘正文第一段当摘要（≤110 字）。关掉则缺摘要直接报错，和产线脚本的 fail-close 一致。',
    hint: '关掉后缺摘要直接报错（fail-close）',
  },
  {
    key: 'allowDirectApi', group: 'run', label: '允许直连', type: 'boolean', default: false,
    description: '允许 proxyUrl 留空时直连 api.weixin.qq.com。开着但本机出口 IP 没进公众号后台白名单会得到 40164。',
    hint: '开之前先把本机出口 IP 加进公众号后台白名单，否则 40164',
  },
  {
    key: 'maxImageMb', group: 'run', label: '单图上限(MB)', type: 'number', step: 0.1, min: 0.1, max: 10, default: 1,
    description: '正文配图上传上限（MB）。微信 uploadimg 硬限制 1MB，调大只会让失败推迟到微信那一端，一般别动。',
    hint: '微信 uploadimg 硬限制 1MB，一般别动',
  },
  {
    key: 'imageMaxEdge', group: 'run', label: '长边上限(px)', type: 'number', step: 10, min: 320, max: 4096, default: 1440,
    description: '压缩时的长边上限（像素）。公众号正文实际显示宽约 677px，1440 是给高分屏留的余量；调小更省流量也更糊。',
    hint: '正文显示宽约 677px，1440 是高分屏余量',
  },
  {
    key: 'pythonPath', group: 'run', label: 'Python 解释器', type: 'text', path: true, default: '',
    description: '压缩配图用的 Python 解释器（需要 Pillow）。留空 = 自动找 DSH 自带 runtime 里的 python，再退到 PATH。',
    hint: '留空 = 自动找 DSH 自带 runtime 里的 python',
  },
  {
    key: 'compressTimeoutMs', group: 'run', label: '压图超时(ms)', type: 'number', step: 1000, min: 10000, max: 600000, default: 120000,
    description: '单张图压缩的超时（毫秒），超时会杀掉压缩进程并在图片报告里写明原因。',
    hint: '超时会杀掉压缩进程并在图片报告里写明',
  },
  {
    key: 'timeoutMs', group: 'run', label: '接口超时(ms)', type: 'number', step: 1000, min: 5000, max: 180000, default: 60000,
    description: '单次微信接口请求超时（毫秒）。代理链路慢可以适当放大。',
    hint: '代理链路慢可以适当放大',
  },
  // 贴图（图片消息）形式规范的全局档。数字与范围从 sticker.js 来，不在这里再抄一遍；
  // 账号的 sticker 块能逐项盖掉这里，单次调用又能盖掉账号——生效值与来源在 plan.rules 里看得见。
  {
    key: 'stickerMinImages', group: 'sticker', ruleKey: 'minImages', label: '贴图最少几张', type: 'number', step: 1,
    min: STICKER_RULE_BY_KEY.minImages.min, max: STICKER_RULE_BY_KEY.minImages.max,
    default: DEFAULT_STICKER_RULES.minImages,
    description: '贴图每条最少几张图（全局默认，账号 sticker.minImages 可覆盖）。微信 1 张就发得出去，所以这是我们自己的口径；单图消息形式的号填 1。',
    hint: STICKER_RULE_BY_KEY.minImages.hint,
  },
  {
    key: 'stickerMaxImages', group: 'sticker', ruleKey: 'maxImages', label: '贴图最多几张', type: 'number', step: 1,
    min: STICKER_RULE_BY_KEY.maxImages.min, max: STICKER_RULE_BY_KEY.maxImages.max,
    default: DEFAULT_STICKER_RULES.maxImages,
    description: '贴图每条最多几张图（全局默认，账号 sticker.maxImages 可覆盖）。20 是微信硬上限，调大只会被微信拒。',
    hint: STICKER_RULE_BY_KEY.maxImages.hint,
  },
  {
    key: 'stickerTitleMax', group: 'sticker', ruleKey: 'titleMax', label: '贴图标题上限', type: 'number', step: 1,
    min: STICKER_RULE_BY_KEY.titleMax.min, max: STICKER_RULE_BY_KEY.titleMax.max,
    default: DEFAULT_STICKER_RULES.titleMax,
    description: '贴图标题最多几字（全局默认，账号 sticker.titleMax 可覆盖）。微信给贴图的硬上限是 32 字，图文才是 64。',
    hint: STICKER_RULE_BY_KEY.titleMax.hint,
  },
  {
    key: 'stickerTextMax', group: 'sticker', ruleKey: 'textMax', label: '贴图说明上限', type: 'number', step: 1,
    min: STICKER_RULE_BY_KEY.textMax.min, max: STICKER_RULE_BY_KEY.textMax.max,
    default: DEFAULT_STICKER_RULES.textMax,
    description: '贴图说明最多几字（全局默认，账号 sticker.textMax 可覆盖）。填 0 = 要求说明留空；要长文就该走图文。',
    hint: STICKER_RULE_BY_KEY.textMax.hint,
  },
]

/** 按 key 索引，校验与渲染都靠它。 */
export const CONFIG_FIELD_BY_KEY = Object.fromEntries(CONFIG_FIELDS.map(row => [row.key, row]))

/** 有全局档的贴图规则字段（面板那四条、normalize 兜底都读它）。 */
export const CONFIG_STICKER_FIELDS = CONFIG_FIELDS.filter(row => row.ruleKey !== undefined)

/** 配置默认值（与 schema 同源）。 */
export function configDefaults() {
  return Object.fromEntries(CONFIG_FIELDS.map(row => [row.key, row.default]))
}

/**
 * 用这张表拼出宿主要读的 `Config` schema。
 * 放在这里而不是 host.js 里，是为了让「面板能改的范围」和「宿主页校验的范围」是同一份定义。
 * @param {object} Schema `@deepseek-ai/schemastery` 的默认导出。
 * @returns {object} Schema.object 结果。
 */
export function buildConfigSchema(Schema) {
  const fields = {}
  for (const row of CONFIG_FIELDS) {
    let node = row.type === 'boolean' ? Schema.boolean() : row.type === 'number' ? Schema.number() : Schema.string()
    if (row.type === 'number') {
      if (row.step !== undefined) node = node.step(row.step)
      if (row.min !== undefined) node = node.min(row.min)
      if (row.max !== undefined) node = node.max(row.max)
    }
    node = node.default(row.default).description(row.description)
    // restart 字段故意不 volatile：见文件头那段说明。
    if (row.restart !== true) node = node.volatile()
    fields[row.key] = node
  }
  return Schema.object(fields)
}

/**
 * 把面板/调用给的一份改动校验成「可以写进配置的键值」。
 *
 * 严格是有原因的：这些值就是行为本身——`allowDirectApi` 勾错会把 appsecret 发到公网，
 * `stickerMinImages` 写成 60 会让以后每条贴图都被拦。所以宁可在这里拒绝，也不写进去再让它烂着。
 *
 * @param {object} patch 只含要改的键（其它键不传就是不动）。
 * @param {{ current?: object, accounts?: string[]|null, skins?: string[]|null }} [options]
 *   current = 当前生效配置（用来把只改一半的贴图规则合起来校验）；accounts/skins 给了就顺手核对存在性。
 * @returns {{ values: object, resets: string[], changes: Array<object>, restart: boolean }}
 *   values = 要写入的值；resets = 要删掉的键（恢复默认）；changes = 逐键的 {key,label,value,reset}，给日志与回执用。
 * @throws 任一项不合法就整体拒绝（一条都不写），消息里点名是哪一项、该填什么。
 */
export function validateConfigPatch(patch, options = {}) {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new Error('改动要传对象：{ stickerMinImages: 3 }')
  }
  const current = options.current ?? {}
  const values = {}
  const resets = []
  const changes = []
  const errors = []

  // 值没变就不写：同值写回 profile，宿主会把本插件重启一次（非 volatile 那两项），白闪一下面板。
  // 皮肤按「生效值」比：profile 里可能还存着旧皮肤名，面板显示的是解析后的 key，别为此重写一遍。
  const accept = (field, value, shown = value) => {
    const before = current[field.key]
    const same = field.type === 'skin'
      ? migrateSkinKey(String(before ?? field.default)) === String(value)
      : before !== undefined && String(before) === String(value)
    if (same) return false
    values[field.key] = value
    changes.push({ key: field.key, label: field.label, value: shown, reset: false })
    return true
  }

  for (const [key, raw] of Object.entries(patch)) {
    const field = CONFIG_FIELD_BY_KEY[key]
    if (field === undefined) {
      errors.push(`不认得的全局参数「${key}」，能改的只有：${CONFIG_FIELDS.map(row => row.key).join('、')}`)
      continue
    }
    if (raw === undefined) continue
    // 留空 = 这一档不再自己写死，退回 schema 默认（面板上那个「恢复默认」就是这个意思）
    if (raw === null || (typeof raw === 'string' && raw.trim() === '')) {
      // profile 里本来就没有这一项，删它不算改动
      if (!(key in current)) continue
      resets.push(key)
      changes.push({ key, label: field.label, value: null, reset: true })
      continue
    }
    if (field.type === 'boolean') {
      // 面板发的是 true/false，人和脚本常写 开/1/on；数字 0 也要认（String 之后统一比）
      const text = typeof raw === 'string' ? raw.trim().toLowerCase() : String(raw)
      let bool
      if (raw === true || raw === false) bool = raw
      else if (text === 'true' || text === '1' || text === 'on' || text === '开') bool = true
      else if (text === 'false' || text === '0' || text === 'off' || text === '关') bool = false
      else {
        errors.push(`${field.label} 只接受 开/关（收到「${String(raw)}」）`)
        continue
      }
      accept(field, bool, bool ? '开' : '关')
      continue
    }
    if (field.type === 'number') {
      const num = Number(typeof raw === 'string' ? raw.trim() : raw)
      if (!Number.isFinite(num)) {
        errors.push(`${field.label} 要的是数字，收到「${String(raw)}」`)
        continue
      }
      if (Number.isInteger(field.step) && !Number.isInteger(num)) {
        errors.push(`${field.label} 要的是整数，收到「${String(raw)}」`)
        continue
      }
      if (field.min !== undefined && num < field.min) {
        errors.push(`${field.label} 要填 ${field.min}~${field.max}，你给的 ${num} 太小（${field.hint}）`)
        continue
      }
      if (field.max !== undefined && num > field.max) {
        errors.push(`${field.label} 要填 ${field.min}~${field.max}，你给的 ${num} 太大（${field.hint}）`)
        continue
      }
      accept(field, num)
      continue
    }
    // 文本 / 路径 / 账号 / 皮肤
    let text = String(raw).trim().replace(/^["'](.*)["']$/, '$1').trim()
    if (text === '') {
      if (!(key in current)) continue
      resets.push(key)
      changes.push({ key, label: field.label, value: null, reset: true })
      continue
    }
    if (field.path === true) {
      if (/[\r\n]/.test(text)) {
        errors.push(`${field.label} 是路径，不能换行`)
        continue
      }
      if (text.length > PATH_MAX) {
        errors.push(`${field.label} 太长了（${text.length} 字，上限 ${PATH_MAX}），像是粘错了`)
        continue
      }
    }
    if (field.type === 'skin') {
      text = migrateSkinKey(text)
      const known = options.skins
      if (Array.isArray(known) && !known.includes(text)) {
        errors.push(`皮肤「${text}」不存在，现有：${known.join('、')}`)
        continue
      }
    }
    if (field.type === 'account') {
      const known = options.accounts
      if (Array.isArray(known) && !known.includes(text)) {
        errors.push(`账号「${text}」不在账号表里，现有：${known.length === 0 ? '（一个都还没配）' : known.join('、')}`)
        continue
      }
    }
    accept(field, text)
  }

  // 贴图那四条要合起来看：只改下限时会拿当前生效的上限比，
  // 否则「下限 12 + 上限 8」这种永远推不出去的号就这么存进去了。
  const stickerKeys = CONFIG_STICKER_FIELDS.map(row => row.key)
  if (stickerKeys.some(key => key in values || resets.includes(key))) {
    const merged = {}
    for (const row of CONFIG_STICKER_FIELDS) {
      const next = row.key in values ? values[row.key] : resets.includes(row.key) ? undefined : current[row.key]
      if (next !== undefined) merged[row.ruleKey] = next
    }
    try {
      normalizeStickerRules(merged, { where: '全局配置' })
    } catch (cause) {
      errors.push(cause instanceof Error ? cause.message : String(cause))
    }
  }

  if (errors.length > 0) throw new Error(errors.join('；'))
  return {
    values,
    resets,
    changes,
    restart: changes.some(row => CONFIG_FIELD_BY_KEY[row.key]?.restart === true),
  }
}
