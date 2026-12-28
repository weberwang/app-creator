import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { posix, resolve } from 'node:path';
import { creatorResourcePathForFile, isCreatorResourcePath } from './creator-resource-location.mjs';

/** 项目共用动态例外清单。普通序列化资源不要求单独建表。 */
export const PLAN_PATH = 'docs/creator-resource-plan.json';
/** 将机制限制在已支持核对实际入口的类别。 */
export const DECISION_METHODS = new Map([
  ['resources.load', 'runtime-path'], ['resources.loadDir', 'directory'],
  ['bundle.load', 'lifecycle'], ['bundle.loadDir', 'lifecycle'],
]);

/** 项目文件必须是规范相对路径，不能穿越软链接读取项目外的依据。 */
export function projectFile(root, file) {
  if (typeof file !== 'string' || !file || file.trim() !== file || /[\\:\0]/u.test(file)
    || file.split('/').some(part => !part || part === '.' || part === '..')) throw new Error('不安全的项目路径 ' + file);
  let absolute = resolve(root);
  for (const part of file.split('/')) {
    absolute = resolve(absolute, part);
    const info = lstatSync(absolute, { throwIfNoEntry: false });
    if (info?.isSymbolicLink()) throw new Error('无法确认链接的项目归属 ' + file);
  }
  return absolute;
}

/** 排除没有具体业务约束的理由，真实性由需求原文、冻结引用及实际调用共同复核。 */
function substantive(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 4000) return false;
  if (/(?:避免|省去|绕过|减少|免去).{0,15}(?:绑定|编辑器|序列化|引用配置)|为了.{0,8}(?:统一管理|实现方便|方便.{0,6}(?:代码|AI))|(?:仅|只)(?:因|为).{0,10}(?:运行时|根据\s*ID)/iu.test(value)) return false;
  const rest = value.replace(/[\s，。、；,;.!！]/gu, '').replace(/(?:为了|便于|方便|统一管理|便于扩展|易于扩展|实现方便|实现|管理|扩展|配置驱动|根据ID查找|按ID查找|通过ID选择|运行时(?:需要|使用|播放|实例化|切换)|减少编辑器操作|项目已经存在resources目录|已有resources目录|加载资源|动态加载|无需绑定|不适用|没有|无|待定|todo|tbd|n\/a|none|true|false)/giu, '');
  return rest.length > 0;
}

/** 只对具体加载需求放行，不能以新增的一行加载代码、输出路径或计划本身作为业务依据。 */
function checkBasis(root, group, refs) {
  const { path, sha256, quote } = group.basis ?? {};
  if (!substantive(quote) || !/^[a-f0-9]{64}$/u.test(sha256) || !/\.(md|txt|json|ya?ml)$/iu.test(path)
    || path === PLAN_PATH || /^(?:assets|library|temp|build)\//iu.test(path)) throw new Error('缺少需求或架构原文依据 basis');
  if (refs && !refs.some(ref => ref?.path === path && ref.sha256 === sha256)) throw new Error('依据未绑定本模块冻结需求或设计 ' + path);
  const file = projectFile(root, path);
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.size > 16 * 1024 * 1024) throw new Error('需求依据不是可读文档');
  const bytes = readFileSync(file);
  if (createHash('sha256').update(bytes).digest('hex') !== sha256 || !bytes.toString('utf8').includes(quote)) {
    throw new Error('需求依据摘要变化或原文不符 ' + path);
  }
}

/** 资源路径键必须与真实目标对应。SpriteFrame、Texture2D 等子资源保留 Creator 专用后缀。 */
export function entryKeyMatches(group, entry) {
  const { file, key, type } = entry;
  const base = group.method.startsWith('bundle.') ? group.root : 'assets/resources';
  if (!file.startsWith(base + '/') || !isCreatorResourcePath(key)) return false;
  const relative = file.slice(base.length + 1);
  const extension = posix.extname(relative);
  const stem = extension ? relative.slice(0, -extension.length) : relative;
  if (group.method.endsWith('Dir')) return stem.startsWith(key + '/');
  const suffix = { SpriteFrame: '/spriteFrame', Texture2D: '/texture' }[type];
  if (suffix && /\.(png|jpe?g|webp|bmp|tga)$/iu.test(file)) return key === stem + suffix;
  return key === stem || Boolean(suffix && key === stem + suffix);
}

/** 前置决策只允许同一消费者和生命周期分组，静态依赖不继承入口的目录授权。 */
function validateGroup(root, group, refs) {
  const { id, method, consumer, serializable, need, entries, dependencies } = group;
  if (typeof id !== 'string' || !/^[\w.-]+$/u.test(id) || !DECISION_METHODS.has(method)) throw new Error('决策编号或加载机制无效');
  projectFile(root, consumer);
  if (!/^assets\/.+\.[cm]?[jt]sx?$/iu.test(consumer) || creatorResourcePathForFile(consumer) !== undefined) {
    throw new Error('consumer 须指向普通 assets 目录中的实际消费脚本');
  }
  const bundle = method.startsWith('bundle.');
  if (need !== DECISION_METHODS.get(method) && !(bundle && need === 'delivery')) throw new Error('需求类别与加载机制不一致');
  if (typeof serializable !== 'boolean') throw new Error('须评估能否序列化 serializable');
  for (const field of ['static_cost', 'reason', 'mechanism', 'load_at', 'cache', 'release', 'failure']) {
    if (!substantive(group[field])) throw new Error('缺少具体的 ' + field + '，不能仅以方便、运行时使用或 ID 选择为由');
  }
  if (serializable && /^(?:低|无成本|可忽略|可接受|正常|合理|不高|0|low)$/iu.test(group.static_cost.trim())) {
    throw new Error('静态引用成本可接受，缺少动态加载必要性');
  }
  if (bundle) {
    projectFile(root, group.root);
    if (!/^assets\/.+/u.test(group.root) || creatorResourcePathForFile(group.root) !== undefined
      || !substantive(group.bundle) || /^(resources|main|internal)$/iu.test(group.bundle)) throw new Error('独立 Bundle 名称或目录无效');
  } else if (group.root || group.bundle) throw new Error('resources 入口不能兼作 Bundle');
  if (!Array.isArray(entries) || !entries.length || !Array.isArray(dependencies)) throw new Error('须区分入口 entries 和静态依赖 dependencies');
  for (const entry of entries) {
    projectFile(root, entry.file);
    if (!/^[A-Za-z_]\w*$/u.test(entry.type) || !entryKeyMatches(group, entry)) throw new Error('入口文件、键或类型不匹配 ' + entry.file);
  }
  for (const file of dependencies) {
    projectFile(root, file);
    if (!file.startsWith('assets/') || creatorResourcePathForFile(file) !== undefined) throw new Error('静态依赖须放在普通目录 ' + file);
  }
  checkBasis(root, group, refs);
}

/** 读取同一份项目规划，工具预检、清单审核和工程复验不得各自发明加载授权。 */
export function readResourcePlan(root, { refs, scope } = {}) {
  const groups = [], errors = [];
  const plan = { groups, errors };
  try {
    const file = projectFile(root, PLAN_PATH);
    if (!existsSync(file)) return plan;
    if (!lstatSync(file).isFile() || lstatSync(file).size > 4 * 1024 * 1024) throw new Error('资源决策清单文件无效或过大');
    const bytes = readFileSync(file);
    plan.sha256 = createHash('sha256').update(bytes).digest('hex');
    const data = JSON.parse(bytes);
    if (data.schemaVersion !== '1.0' || !Array.isArray(data.groups)) throw new Error('动态决策须声明 schemaVersion 1.0 和 groups');
    const ids = new Set();
    for (const group of data.groups) {
      try {
        if (ids.has(group.id)) throw new Error('重复决策编号');
        ids.add(group.id);
        // 已有项目仅要求当前工作项绑定实际使用的决策，其他组仍在全项目审计中报告。
        const local = !scope || scope(group.consumer) || group.entries?.some?.(row => scope(row.file));
        validateGroup(root, group, local ? refs : undefined);
        groups.push(group);
      } catch (error) {
        errors.push({ id: group?.id, consumer: group?.consumer, files: Array.isArray(group?.entries) ? group.entries.map(row => row?.file) : [],
          message: String(group?.id ?? '未编号') + ' ' + error.message });
      }
    }
  } catch (error) { errors.push({ message: error.message }); }
  return plan;
}

/** 生产合同可能尚未分派最终资产编号。此时按已有项目决策匹配文件，正式清单仍须另核消费方。 */
export function checkCreatorProductionOutputs(entries, root, error) {
  if (!Array.isArray(entries)) return;
  let plan;
  for (const [i, entry] of entries.entries()) {
    const file = entry?.runtime_file ?? entry?.runtimeFile;
    if (creatorResourcePathForFile(file) === undefined) continue;
    plan ??= root ? readResourcePlan(root) : { groups: [] };
    if (!plan.groups.some(group => group.entries.some(row => row.file === file.replaceAll('\\', '/')))) {
      error('expected_assets[' + i + '] 的 resources 入口缺少事前动态加载决策 ' + file, { missing: 'resource_loading' });
    }
  }
}

/** 独立图集文件门也核对生产前决策，图集声明和生成报告不能互相充当必要性依据。 */
export function checkAtlasDecision(asset, root, errors) {
  const file = asset?.frame_animation?.spritesheet?.file;
  if (creatorResourcePathForFile(file) === undefined) return;
  const loading = asset.resource_loading;
  if (!root || !readResourcePlan(root).groups.some(group => group.id === loading?.decision
    && group.method === loading.method && group.entries.some(row => row.file === file))) {
    errors.push('动态图集须绑定真实的 resource_loading 决策和对应入口 ' + file);
  }
}

/** 图集导出前只核对已存在的业务依据和本张原图，不能由加载键反推动态需求。 */
export function assertPlannedAtlas(output) {
  const path = resolve(output).replaceAll('\\', '/');
  const marker = path.toLowerCase().lastIndexOf('/assets/resources/');
  if (marker < 0) return;
  const root = path.slice(0, marker + 1);
  const file = path.slice(marker + 1);
  const plan = readResourcePlan(root);
  if (!plan.groups.some(group => group.method.startsWith('resources.') && group.entries.some(row => row.file === file))) {
    throw new Error('图集输出前须有匹配的动态加载必要性决策 ' + PLAN_PATH + ' ' + plan.errors.map(row => row.message).join('；'));
  }
}
