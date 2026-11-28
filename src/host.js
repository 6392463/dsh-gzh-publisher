/**
 * dsh-gzh-publisher — 公众号排版 + 草稿箱推送（Host 半边）。
 *
 * 把「自媒体工作台」（或任何来源的 Markdown）产出的文章，按内置/自定义排版皮肤
 * 渲染成公众号 HTML，配图传微信图床，然后走代理推到**草稿箱**。
 * 骨架只有一套，号与号之间只差皮肤：设置里加一条账号（选一套皮肤）就能多一个号，
 * 嫌四套内置配色不合适就在设置里新建皮肤 —— 不绑定任何具体的人或号。
 *
 * 配置项几乎都声明 volatile：面板「设置 → 全局参数」或 gzh_config_set 存完就地生效（读值走
 * readValue，兼容 volatile cell 与普通值 —— 和 dsh-compaction-policy 同一套做法）。
 * 只有 dataDir / mediaDeskDir 不声明 volatile：它们在 apply 里被 createStore/createMediaDesk
 * 抓住一次，就地改只会变成「面板显示新目录、实际还在读老目录」，所以宁可让宿主重载一次插件。
 * 字段清单、范围、默认值、校验都在 config-fields.js 里，宿主 schema 与面板表单共用它。
 *
 * 账号密钥不放这里：它们存在插件自己的 `~/.dsh/gzh-publisher/accounts.json`，
 * 由 gzh_account_set 写、任何工具输出都只回显尾 4 位。
 *
 * @module dsh-gzh-publisher
 */
import Schema from '@deepseek-ai/schemastery'
import { migrateSkinKey } from './layout.js'
import { DEFAULT_STICKER_RULES, sanitizeStickerRules } from './sticker.js'
import { CONFIG_STICKER_FIELDS, buildConfigSchema, configDefaults } from './config-fields.js'
import { createStore } from './store.js'
import { createMediaDesk } from './media-desk.js'
import { registerTools } from './tools.js'
import { registerApiRoutes } from './routes.js'

/** 设置命名空间 == bundle row id，设置界面靠这个对上。 */
export const name = 'gzh-publisher'

/** apply 之前需要就绪的服务。 */
export const inject = ['tools']

/**
 * 宿主要读的配置 schema：字段、默认值、范围、说明全部来自 config-fields.js 那张表，
 * 面板渲染输入框与 routes 校验改动用的也是同一张表——「宿主页不许填的数」和「面板不许提交的数」
 * 必须是同一个口径，所以这里不写字面量。
 */
export const Config = buildConfigSchema(Schema)

/**
 * 读一个可能是 volatile cell 的配置值。
 * `Schema.volatile()` 字段在某些边界是 `{ get }` 惰性单元，在另一些边界是普通值；
 * 这样读两种都对。
 * @param value 普通值 / volatile cell / undefined。
 * @returns 底层值。
 */
function readValue(value) {
  if (value !== null && typeof value === 'object' && typeof value.get === 'function') {
    try {
      return value.get()
    } catch {
      return undefined
    }
  }
  return value
}

/**
 * 贴图规则里有全局档的字段（配置里用扁平名 `stickerMinImages`，规则内部叫 `minImages`）。
 * coverFirst 没有全局档：首图当不当封面是某个号的形式习惯，不是全站参数。
 */
const STICKER_GLOBAL_KEYS = CONFIG_STICKER_FIELDS

/** 配置默认值：和 schema、面板共用 config-fields.js 那张表，不在这里抄第二份数。 */
const DEFAULTS = configDefaults()

/**
 * 把运行时给的任何配置形状归一化成普通对象，工具层就不必关心 cell/值差异。
 * @param input 原始 config 或设置面板给的 section。
 * @returns 普通配置对象。
 */
export function normalize(input) {
  if (input === null || typeof input !== 'object') return { ...DEFAULTS }
  const out = {}
  for (const [key, fallback] of Object.entries(DEFAULTS)) {
    const value = readValue(input[key])
    out[key] = value === undefined || value === null || value === '' ? fallback : value
  }
  const maxImageMb = Number(out.maxImageMb)
  out.maxImageMb = Number.isFinite(maxImageMb) && maxImageMb > 0 ? maxImageMb : DEFAULTS.maxImageMb
  const timeoutMs = Number(out.timeoutMs)
  out.timeoutMs = Number.isFinite(timeoutMs) && timeoutMs >= 5000 ? timeoutMs : DEFAULTS.timeoutMs
  const imageMaxEdge = Number(out.imageMaxEdge)
  out.imageMaxEdge = Number.isFinite(imageMaxEdge) && imageMaxEdge >= 320 ? Math.min(imageMaxEdge, 4096) : DEFAULTS.imageMaxEdge
  const compressTimeoutMs = Number(out.compressTimeoutMs)
  out.compressTimeoutMs = Number.isFinite(compressTimeoutMs) && compressTimeoutMs >= 10000
    ? Math.min(compressTimeoutMs, 600000)
    : DEFAULTS.compressTimeoutMs
  out.enabled = out.enabled === true || out.enabled === 'true'
  out.autoDigest = out.autoDigest === true || out.autoDigest === 'true'
  out.allowDirectApi = out.allowDirectApi === true || out.allowDirectApi === 'true'
  // 老配置里的皮肤名（曾按号命名）在这里就换算成中性 key，工具层只认新 key。
  out.defaultLayout = migrateSkinKey(String(out.defaultLayout))
  // 贴图规则的全局档：坏值夹回合法范围，绝不在这里抛——normalize 是在插件激活路径上跑的，
  // 为一个数字让整个插件加载不了，比这个数错着更糟。真正的口径由 resolveStickerRules 汇总。
  const sticker = sanitizeStickerRules(
    Object.fromEntries(STICKER_GLOBAL_KEYS.map(row => [row.ruleKey, out[row.key]])),
    '全局配置',
  )
  for (const row of STICKER_GLOBAL_KEYS) {
    out[row.key] = sticker[row.ruleKey] ?? DEFAULT_STICKER_RULES[row.ruleKey]
  }
  return out
}

/**
 * 插件入口。
 * @param ctx Cordis 上下文。
 * @param config 本行（row）的配置，可能是 volatile cell 的组合。
 */
export function apply(ctx, config) {
  const settings = () => normalize(config)
  const store = createStore({ dir: settings().dataDir || undefined })
  // 皮肤曾经按号名命名，现在换成中性 key：老名字在 LEGACY_SKIN_KEYS 里指过来就能继续用。
  // 幂等，每次激活跑一遍，迁移过就没有可改的。
  const migrated = store.migrateAccounts()
  const desk = createMediaDesk({ dir: settings().mediaDeskDir || undefined })
  const log = (...args) => ctx.logger?.info?.('gzh-publisher', ...args)

  /**
   * 面板里改全局参数的唯一合法出口：宿主的 configEditor。
   * 它负责保留 patch 里别的插件的行、校验候选值、并拒绝被更高层覆盖的值——
   * 所以绝不自言自语地重写 cordis.patch.yml。校验在 routes 里先按 config-fields 那张表过一遍，
   * 报错才说得出是哪一项、该填多少。
   */
  const entry = ctx.fiber?.entry
  const editorOf = () => {
    try {
      return typeof ctx.get === 'function' ? ctx.get('configEditor') : undefined
    } catch {
      return undefined
    }
  }
  const configWritable = () => editorOf() !== undefined && entry !== undefined
  const saveConfig = async (values, resets) => {
    if (entry === undefined) {
      throw new Error('拿不到本插件在 profile 里的 row（ctx.fiber.entry 是空的），改不了全局参数：请到 DSH 设置 → 插件 → 公众号草稿推送 → 配置 里改')
    }
    const editor = editorOf()
    if (editor === undefined) {
      throw new Error('这个宿主没提供 configEditor 服务，改不了全局参数：请到 DSH 设置 → 插件 → 公众号草稿推送 → 配置 里改')
    }
    if (typeof editor.edit !== 'function') {
      throw new Error(`configEditor 没有 edit 方法（它给出的是：${Object.keys(editor).join('、') || '空对象'}），请到 DSH 设置里改`)
    }
    await editor.edit(entry, current => {
      const next = { ...(current ?? {}) }
      for (const key of resets ?? []) delete next[key]
      return { ...next, ...(values ?? {}) }
    })
  }

  // 工具与面板共用同一份写入口：gzh_config_set 与面板「全局参数」页最后都落到这里的 saveConfig。
  const { disposers, call, names } = registerTools(ctx, { config: settings, store, desk, log, saveConfig, configWritable })
  // remount（非 volatile 字段变了）时把工具摘干净，避免重复注册。
  ctx.effect(() => () => {
    for (const dispose of disposers.splice(0).reverse()) {
      if (typeof dispose === 'function') dispose()
    }
  }, 'gzh-publisher: tools')

  // 面板要走的 HTTP 路由。webServer 在无头场景可能不存在，所以可选注入：
  // 缺它只是没有面板，gzh_* 工具照常可用。
  ctx.inject(['webServer'], webCtx => {
    try {
      return registerApiRoutes(webCtx, {
        api: { call, names }, store, desk, config: settings, log, saveConfig, configWritable,
      })
    } catch (cause) {
      log(`面板路由没注册上：${cause.message}（工具仍然可用）`)
      return () => {}
    }
  })

  log(`已就绪，账号表 ${store.accountsFile}，皮肤表 ${store.skinsFile}`)
  if (migrated.length > 0) {
    log(`已把 ${migrated.length} 处旧皮肤名换成中性 key：${migrated.map(row => `${row.key}:${row.from}→${row.to}`).join('，')}`)
  }
}
