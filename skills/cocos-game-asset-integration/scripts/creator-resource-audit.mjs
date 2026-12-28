import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { isDirectEntry } from '../../app-skill-runtime/direct-entry.mjs';
import { analyzeCreatorLoading } from './creator-loading-analysis.mjs';
import { creatorInventory } from './creator-resource-inventory.mjs';
import { DECISION_METHODS, PLAN_PATH, readResourcePlan } from './creator-resource-plan.mjs';
import { formalOutputs, validateAssetResourceLocations } from './asset-resource-locations.mjs';

/** get 和预加载只作为辅助证据，不能把一次缓存查询当成实际加载。 */
function loadMethod(method) {
  return method.replace(/\.preloadDir$/u, '.loadDir').replace(/\.(preload|get)$/u, '.load');
}

/** 验证消费者、资源键、类型和具体机制来自同一调用，不能将不同脚本的零散证据拼接。 */
function relates(call, group, entry) {
  return call.file === group.consumer && loadMethod(call.method) === group.method
    && call.key === entry.key && (!group.bundle || call.bundle === group.bundle)
    && (!call.type || call.type === entry.type);
}

/** 可能出现多个调用者。已确认的静态用途不排斥独立核实的动态用途。 */
function consumersFor(index, file) {
  return [...(index.incoming.get(file) ?? [])];
}

/** 静态依赖须能追溯到本组实际入口。其他场景碰巧使用同一资源不能证明该组已绑定。 */
function linkedToEntry(index, file, entries) {
  const seen = new Set([file]);
  const pending = [file];
  while (pending.length) {
    for (const parent of index.incoming.get(pending.pop()) ?? []) {
      if (entries.includes(parent)) return true;
      if (!seen.has(parent)) {
        seen.add(parent);
        pending.push(parent);
      }
    }
  }
  return false;
}

/** 将常见导入类型与调用参数交叉核对。未知导入器不能据此推断未使用。 */
function importedType(index, { file, type }) {
  const mapped = { SpriteFrame: 'spriteframe', Texture2D: 'texture', Prefab: 'prefab', AudioClip: 'audioclip',
    ImageAsset: 'image', JsonAsset: 'json', AnimationClip: 'animationclip' }[type];
  const importers = index.importers.get(file);
  if (!mapped || !importers) return true;
  return importers.has(mapped) || (mapped === 'audioclip' && importers.has('audio'))
    || (mapped === 'animationclip' && importers.has('animation')) || (mapped === 'texture' && importers.has('texture2d'));
}

/** 检查清单、文件和入口。范围只由控制器传入，未归属本次工作的历史问题也会保留在报告中。 */
export function auditCreatorResources(root, { manifest, stage = 'verify', scope, refs, moduleRefs, planned = [] } = {}) {
  if (!['plan', 'verify'].includes(stage)) throw new Error('资源审计阶段只允许 plan 或 verify');
  const verify = stage === 'verify';
  const issues = [], uses = [], outputs = new Set();
  if (manifest && !Array.isArray(manifest.assets)) throw new Error('正式清单须提供 assets 数组');
  for (const asset of manifest?.assets ?? []) {
    if (!asset || typeof asset !== 'object') continue;
    try { for (const file of formalOutputs(asset)) if (file.startsWith('assets/')) outputs.add(file); }
    catch { /* 正式资产校验会按原清单位置报告无效的生产合同。 */ }
  }
  /** 没有工作项作用域的独立命令核对整个项目；控制器将正式输出及其消费者纳入本轮。 */
  const owned = file => Boolean(file && (outputs.has(file) || !scope || scope(file)));
  const plan = readResourcePlan(root, { refs, scope: owned });
  const index = creatorInventory(root);
  const { calls, importers, uncertain } = analyzeCreatorLoading(index.sources);
  const groups = plan.groups;
  const unknown = calls.filter(call => !call.key || (call.method.startsWith('bundle.') && !call.bundle));
  /** 记录分级、路径和证据。未知用途必须核实，不能自动按孤儿资源处理。 */
  function issue(level, file, reason, related = [], line) {
    const blocking = !scope || !file || owned(file) || related.some(owned);
    issues.push({ level, file, ...(line && { line }), reason, blocking });
  }
  for (const error of plan.errors) issue('needs-evidence', error.consumer ?? PLAN_PATH, error.message, error.files);
  for (const row of [...index.issues, ...uncertain]) issue('pending', row.file, row.reason, [], row.line);
  for (const row of importers) {
    // 已规划的按需建目录与把特殊目录当作导入总根是两件事。
    if (row.kind === 'create-root' && groups.some(group => group.method.startsWith('resources.'))) continue;
    issue('violation', row.file, row.reason, [], row.line);
  }
  for (const [i, asset] of (manifest?.assets ?? []).entries()) {
    if (!asset || typeof asset !== 'object') { issue('violation', null, '资源条目必须是对象'); continue; }
    for (const message of validateAssetResourceLocations(asset, [], 'assets[' + i + ']', plan)) {
      issue('needs-evidence', null, message);
    }
  }

  // 执行计划中的目录授权不能预先开放整个 resources 子树，必须细分到有决策的文件。
  const approved = new Set(groups.flatMap(group => group.entries.map(entry => entry.file)));
  for (const path of planned) {
    const file = path.replaceAll('\\', '/').replace(/\.meta$/iu, '');
    if (/^assets\/resources(?:\/|$)/iu.test(file) && !approved.has(file)) {
      issue('needs-evidence', path, '实施计划不得将 resources 作为统一输出根或预先授权未决策文件');
    }
  }
  const active = groups.filter(group => owned(group.consumer) || group.entries.some(entry => owned(entry.file))
    || group.dependencies.some(owned));
  if (refs && active.length && !refs.some(ref => ref?.path === PLAN_PATH && ref.sha256 === plan.sha256)) {
    issue('needs-evidence', null, '须在生产前通过 systemCoverage.modules[].designRefs 冻结 ' + PLAN_PATH);
  }
  // 各正式入口都须与项目实际调用匹配。规划期允许未来的文件尚未创建。
  for (const group of groups) {
    const files = group.entries.map(entry => entry.file);
    const related = [group.consumer, ...files, ...group.dependencies];
    if (moduleRefs && active.includes(group)) {
      for (const local of moduleRefs(group)) {
        if (!local.some(ref => ref.path === PLAN_PATH && ref.sha256 === plan.sha256)
          || !local.some(ref => ref.path === group.basis.path && ref.sha256 === group.basis.sha256)) {
          issue('needs-evidence', null, '所属模块没有冻结当前决策及业务依据 ' + group.id);
        }
      }
    }
    if (verify && group.bundle && index.bundles.get(group.root) !== group.bundle) {
      issue('pending', group.root, '未从 Creator 目录 .meta 确认 Bundle ' + group.bundle, related);
    }
    for (const entry of group.entries) {
      const matches = calls.filter(call => call.method === group.method && relates(call, group, entry));
      const file = entry.file;
      const incoming = consumersFor(index, file);
      uses.push({ file, decision: group.id, staticConsumers: incoming, loads: matches });
      if (!verify) continue;
      if (!index.files.has(file)) issue('violation', file, '已规划动态入口文件不存在', related);
      else if (!index.imports.has(file)) issue('pending', file, '须从 Creator .meta 核实入口导入身份', related);
      else if (!importedType(index, entry)) issue('pending', file, '实际导入类型或子资源不匹配 ' + entry.type, related);
      if (!matches.length) {
        const unresolved = unknown.some(call => call.file === group.consumer)
          || uncertain.some(row => row.file === group.consumer);
        issue(unresolved ? 'pending' : 'violation', file, unresolved
          ? '消费方存在未解析的封装、键或分包，请核实实际调用'
          : '缺少与决策匹配的实际加载调用 ' + group.consumer + ' ' + group.method + ' ' + entry.key + ' ' + entry.type,
        [...related, ...incoming]);
      } else if (!matches.some(call => call.type === entry.type)) {
        issue('pending', file, '实际资源类型不能静态确认，须核对导入类型和消费者', related);
      }
    }
    if (verify) for (const dep of group.dependencies) {
      if (!index.files.has(dep)) issue('violation', dep, '静态依赖文件不存在', related);
      else if (!linkedToEntry(index, dep, files)) issue('pending', dep, '未核实静态依赖与当前入口的序列化引用', related);
    }
  }

  for (const call of calls) {
    const { file, line, method, key, bundle } = call;
    const related = call.via ?? [];
    if (method === 'assetManager.loadBundle') {
      if (!key) issue('pending', file, 'Bundle 名称无法解析', related, line);
      else if (!groups.some(group => group.bundle === key)) {
        issue('needs-evidence', file, '独立分包缺少交付或生命周期依据 ' + key, related, line);
      }
      continue;
    }
    if (!DECISION_METHODS.has(loadMethod(method)) || !key || (method.startsWith('bundle.') && !bundle)) {
      issue('pending', file, '请核实动态加载入口 ' + method + ' 的机制、消费者和实际键', related, line);
      continue;
    }
    if (!groups.some(group => group.entries.some(entry => relates(call, group, entry)))) {
      issue('needs-evidence', file, '新增调用不能证明必要性，未匹配已规划的入口、键和类型 ' + method + ' ' + key, related, line);
    }
  }
  for (const [file, name] of index.bundles) {
    if (!groups.some(group => group.root === file && group.bundle === name)) {
      issue('needs-evidence', file, 'Creator 已启用独立 Bundle，缺少分包或生命周期决策 ' + name,
        [file + '.meta', ...[...index.files].filter(path => path.startsWith(file + '/'))]);
    }
  }
  // 直接扫描特殊目录而非仅枚举正式清单，避免漏报入口 Prefab 的间接依赖及未登记输出。
  for (const file of index.resources) {
    if (approved.has(file)) continue;
    const incoming = consumersFor(index, file);
    const relative = file.slice('assets/resources/'.length).replace(/\.[^/.]+$/u, '');
    const candidates = calls.filter(call => call.method.startsWith('resources.') && call.key
      && (call.method.endsWith('Dir') ? relative.startsWith(call.key + '/')
        : call.key.replace(/\/(?:spriteFrame|texture)$/u, '') === relative));
    const related = [...incoming, ...candidates.map(call => call.file), file + '.meta'];
    uses.push({ file, staticConsumers: incoming, loads: candidates });
    if (candidates.length || !verify) {
      issue('needs-evidence', file, 'resources 文件缺少独立的动态加载必要性决策', related);
    } else if (unknown.length || uncertain.length || index.issues.length) {
      issue('pending', file, '存在无法解析的入口或引用，不能判定为未使用', related);
    } else {
      issue('violation', file, incoming.length ? '仅有静态引用，入口依赖不应随迁至 resources：' + incoming.join('、')
        : 'resources 文件没有有效消费者', related);
    }
  }
  // 非视觉模块也可能交付音效、Prefab 和配置。按本轮实际拥有的正式资源补审，不给旧项目强制改目录。
  if (verify && planned.length) for (const file of index.files) {
    if (owned(file) && /\.(?:png|jpe?g|webp|wav|mp3|ogg|ttf|otf|prefab|anim)$/iu.test(file)) outputs.add(file);
  }
  if (verify) for (const file of outputs) {
    if (!index.files.has(file)) issue('violation', file, '正式输出未落盘');
    else if (!approved.has(file) && !index.resources.has(file) && !/\.(scene|fire|ts|js)$/iu.test(file)
      && !index.incoming.has(file)) issue('pending', file, '未核实正式输出的主资源或子资源 UUID 序列化绑定');
  }
  const blocking = issues.filter(row => row.blocking);
  const status = blocking.some(row => row.level === 'violation') ? 'BLOCKED'
    : blocking.length ? 'PENDING' : 'PASS';
  return { status, stage, issues, calls, uses, references: index.edges, resources: [...index.resources] };
}

/** 为清单与工程门提供一致的可定位错误，非本批历史问题只在审计报告中列出。 */
export function resourceErrors(report) {
  const levels = { violation: '违规', 'needs-evidence': '缺少依据', pending: '待核实' };
  return report.issues.filter(row => row.blocking).map(row => 'Cocos 资源' + levels[row.level] + ' '
    + (row.file ?? '当前清单') + (row.line ? ':' + row.line : '') + ' ' + row.reason);
}

/** 独立审计入口只输出报告，不写入或移动任何项目资源。 */
if (isDirectEntry(import.meta.url)) {
  try {
    const { values } = parseArgs({ options: { 'project-root': { type: 'string' }, stage: { type: 'string' }, manifest: { type: 'string' } } });
    const root = resolve(values['project-root'] ?? '.');
    const manifest = values.manifest ? JSON.parse(readFileSync(resolve(root, values.manifest), 'utf8')) : undefined;
    const report = auditCreatorResources(root, { stage: values.stage, manifest });
    console.log(JSON.stringify(report, null, 2));
    process.exitCode = report.status === 'PASS' ? 0 : 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
