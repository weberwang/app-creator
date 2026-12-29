import { recordKey, recordPath } from './reference-keys.mjs';
import { isDeepStrictEqual } from 'node:util';
import { projectWorkItems } from './project-presence.mjs';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { atomicWriteJson, readJson, repoPath, WorkflowError } from './io.mjs';
import { readReferenced, reviewStageRoot } from './stage5-review-records.mjs';
import { readBoundProductionScope } from './production-scope.mjs';
import { currentGameContentPlan, readGameRequirements } from './game-project.mjs';
import { handoff } from './requirement-exploration.mjs';
import { readRoundScope } from './requirement-rounds.mjs';
import { workshopMarkdownHeadingRanges, workshopMarkdownTables } from './app-workshop-markdown.mjs';

/** 缺项按制作任务处理，不根据执行报告收缩范围或推测通过。 */
export function incomplete(message) {
  throw new WorkflowError('灰盒退回 V1 制作，补齐后复验关联功能和完整循环：' + message, 'GRAYBOX_REWORK');
}

let schema;

/** 制作与实测共用严格的输入定义，避免手填覆盖率、额外审批标记或任意排除项。 */
export function validateGraybox(kind, value) {
  if (!schema) {
    const definition = JSON.parse(readFileSync(new URL('../../schemas/graybox-run.schema.json', import.meta.url)));
    const Ajv = createRequire(import.meta.url)('../../../app-skill-runtime/dependencies.cjs')('ajv/dist/2020.js');
    schema = new Ajv({ ownProperties: true }).addSchema(definition, 'graybox');
  }
  const check = schema.getSchema(kind === 'run' ? 'graybox' : 'graybox#/$defs/' + kind);
  if (!check(value)) {
    const error = check.errors[0];
    incomplete((kind === 'scope' ? '玩法方案' : '运行记录') + ' ' + kind + ' ' + error.instancePath + ' ' + error.message);
  }
}

/** 编号同时用于轨迹和用例，不允许空值或口头豁免。 */
function required(value, label) {
  if (typeof value !== 'string' || !value.trim() || /^(?:待定|待验证|TODO|TBD|N\/?A|不适用|-)$/iu.test(value.trim())) {
    incomplete('缺少' + label);
  }
  return value.trim();
}

/** 取冻结文件原件，禁止用清单内自行汇总的“需求数”替代。 */
function source(repo, ref, label) {
  const file = readReferenced(repo, ref, label, 8 * 1024 * 1024);
  try { return JSON.parse(file.bytes); } catch { incomplete(label + '不是有效 JSON'); }
}

/** 结构化功能表由 GDD 确认。旧稿保留原文逐段核验，不能因缺表把整章视为无玩法。 */
export function gameFacts(text, add, features) {
  const routes = [], combinations = [];
  const headings = workshopMarkdownHeadingRanges(text);
  const lines = text.split(/\r?\n/u);
  for (const heading of headings.filter(h => h.tag === 'h2' && ['完整游戏循环', '核心规则与状态', '试玩证据与验收'].includes(h.title))) {
    const end = headings.find(h => h.start > heading.start && h.tag === 'h2')?.start;
    const section = lines.slice(heading.end, end).join('\n');
    const fields = ['功能编号', '功能名称', '所属系统', '核心玩法', '玩家操作', '关联功能', '失败条件', '恢复方式'];
    for (const [header, ...rows] of workshopMarkdownTables(section)) {
      // 同一份已签署的流程表提供顺序与组合下限，模块不可把它拆成若干局部成功。
      if (header[0] === '循环编号') {
        if (header.join('|') !== '循环编号|功能顺序|验收用例' || !rows.length) incomplete('GDD 完整循环表列不完整');
        for (const [id, sequence, caseId] of rows) {
          const ids = sequence.split(',').map(value => required(value, '循环功能编号'));
          add('paths', 'loop:' + required(id, '循环编号'), ids.join(' → '), caseId);
          routes.push(ids);
        }
        continue;
      }
      if (header[0] === '组合编号') {
        if (header.join('|') !== '组合编号|功能组合|验收用例' || !rows.length) incomplete('GDD 关键组合表列不完整');
        for (const [id, group, caseId] of rows) {
          const functionIds = group.split(',').map(value => required(value, '组合功能编号'));
          combinations.push({ id: 'gdd:' + required(id, '组合编号'), functionIds, caseId: required(caseId, '组合用例') });
        }
        continue;
      }
      if (header[0] !== fields[0]) continue;
      if (header.join('|') !== fields.join('|') || !rows.length) incomplete('GDD 灰盒功能表列不完整');
      for (const [id, name, system, core, operation, links, failure, recovery] of rows) {
        if (features.has(id) || !['是', '否'].includes(core)) incomplete('GDD 功能重复或核心属性无效 ' + id);
        features.set(id, { id, name, system, core: core === '是', operation,
          related: links === '-' ? [] : links.split(',').map(value => value.trim()), failure, recovery });
      }
    }
    section.split(/\n\s*\n/u).filter(part => part.trim()).forEach((part, index) =>
      add('paths', 'GDD:' + heading.title + ':' + index, part.trim()));
  }
  return { routes, combinations };
}

/** 生产总范围按版本展开。步骤、转移、路径各保留自身身份和原用例，即便跨批复用同一验收命令。 */
function productionTargets(production, add, paths) {
  if (!production) return;
  const { scope } = production;
  for (const row of scope.objects) add('regions', 'object:' + row.objectId, row.objectId);
  for (const row of scope.regions ?? []) add('regions', 'region:' + row.regionId, row.description);
  for (const row of scope.states) add('states', 'scope-state:' + row.stateId, row.description);
  for (const row of scope.steps) {
    add('paths', 'scope-step:' + row.stepId, [row.precondition, row.action, row.expectedResult].join(' → '), row.caseId);
    if (row.objectIds.length > 1) add('links', 'interaction:' + row.stepId, row.objectIds.join(' → '), row.caseId);
  }
  for (const row of scope.transitions) {
    const from = production.states.get(row.fromStateId), to = production.states.get(row.toStateId);
    add(from.objectId === to.objectId ? 'states' : 'links', 'scope-transition:' + row.transitionId,
      [row.fromStateId, row.trigger, row.toStateId, row.expectedResult].join(' → '), row.caseId);
  }
  for (const row of scope.paths ?? []) {
    const id = 'path:' + row.pathId;
    add('paths', id, row.stepIds.join(' → '), row.caseId);
    paths.push({ id, checks: row.stepIds.map(step => 'scope-step:' + step) });
  }
  for (const batch of scope.batches) {
    for (const row of batch.contentPlan ?? []) add('paths', 'content:' + batch.batchId + ':' + row.contentIds.join(','),
      row.description, row.caseId);
  }
}

/** 同一生产总范围内的协作者按已绑定方案交接。归档后不因新增工作项或后续美术返修污染原版范围。 */
function participants(repo, work, previous) {
  if (!work.productionScopeRef) return [];
  if ((work.visual?.stage ?? work.moduleStage) !== 'V1') {
    return previous?.snapshot.basis.members ?? [];
  }
  const candidates = projectWorkItems(repo, work, ['SCENE', 'MODULE', 'DISPLAY_LAYER', 'PAGE']);
  const paths = new Set(candidates.map(row => row.path));
  // 用户可以指定非标准工作项路径，因此显式依赖及整版视觉来源也参与检索。
  const listed = readJson(repo, work.productionScopeRef.path).versionVisual?.workItemPaths ?? [];
  for (const path of [...listed, ...(work.productionDependencies ?? []).map(row => row.workItemRef.path)]) {
    if (paths.has(path) || !existsSync(repoPath(repo, path).absolute)) continue;
    candidates.push({ path, work: readJson(repo, path) });
    paths.add(path);
  }
  const members = [];
  for (const { path, work: peer } of candidates) {
    if (peer.workItemId === work.workItemId || peer.projectId !== work.projectId || peer.stack !== work.stack
      || peer.productionScopeRef?.path !== work.productionScopeRef?.path || peer.gameProjectRef?.path !== work.gameProjectRef?.path
      || peer.visual?.designIntent === 'proposal') continue;
    const ref = peer.visual?.modulePlanRef ?? peer.modulePlanRef;
    if (!ref) continue;
    const plan = source(repo, ref, '协作玩法方案');
    if (!plan.grayboxScope && !(peer.workItemType === 'SCENE' && peer.gameMount !== 'hud') && peer.workItemType !== 'MODULE') continue;
    if (plan.workItemId !== peer.workItemId) incomplete('协作方案工作项不符 ' + path);
    validateGraybox('scope', plan.grayboxScope ?? {});
    if (!Array.isArray(plan.entries)) incomplete('协作模块缺少功能和验收条目 ' + path);
    const entries = plan.entries.filter(row => row.kind !== 'element');
    const handover = handoff({ module: readRoundScope(repo, peer, 'module', path).view });
    members.push({ path, workItemId: peer.workItemId, system: plan.objectId ?? peer.workItemId,
      entries, rules: plan.rules, handover, spec: plan.grayboxScope });
  }
  return members.sort((a, b) => a.path.localeCompare(b.path, 'en'));
}

/** 按稳定功能编号合并同一机制，保留成员自己的验收和组合，不合并同名的无关条目。 */
function includeParticipants(members, functions, extras, add, combinations) {
  for (const member of members) {
    const prefix = 'member:' + member.workItemId + ':';
    for (const row of member.handover) add('paths', prefix + 'proposal:' + row.id, row.design ?? row.title);
    for (const row of member.entries) {
      const feature = row.kind === 'function';
      if (feature && functions.has(row.id) && functions.get(row.id).requirementId !== row.requirementId) {
        incomplete('跨模块功能编号指向不同需求，请分开登记 ' + row.id);
      }
      if (feature && !functions.has(row.id)) {
        functions.set(row.id, row);
        extras.set(row.id, { system: member.system, ...member.spec?.features?.find(item => item.id === row.id), ...extras.get(row.id) });
      }
      add(['state', 'transition'].includes(row.kind) ? 'states' : 'paths', prefix + row.kind + ':' + row.id,
        row.acceptance, row.requirementId, feature ? row.id : undefined);
    }
    for (const combo of [...(member.rules?.combinations ?? []), ...(member.spec?.combinations ?? [])]) {
      combinations.push({ ...combo, id: prefix + combo.id });
    }
  }
}

/** 只读推导清单，未冻结的预览不会递增已保存的轮次。 */
export function grayboxScope(repo, work) {
  return buildScope(repo, work, readScope(repo, work));
}

/** 把各项独立验收条件投影为有序、可复核的范围，计划可追加要求，不能替换已确认的事实。 */
function buildScope(repo, work, previous) {
  const planRef = work.visual?.modulePlanRef ?? work.modulePlanRef;
  const plan = source(repo, planRef, 'V1 模块方案');
  const spec = plan.grayboxScope ?? {};
  if (plan.workItemId !== work.workItemId || (work.visual && plan.objectId !== work.visual.objectId)) incomplete('当前工作项或对象与方案不匹配');
  validateGraybox('scope', spec);
  if (!Array.isArray(plan.entries)) incomplete('方案缺少有效的功能条目');
  const targets = [], paths = [], frozen = new Map(), keys = new Set();
  const basis = { workItemId: work.workItemId, projectId: work.projectId, stack: work.stack, batch: work.productionBatchId,
    project: work.gameProjectRef, planRef, production: work.productionScopeRef, objective: work.objective };
  /** 分母只来自上游资料，编号冲突必须回到方案解决。 */
  function add(metric, id, description, caseId = id, functionId) {
    if (keys.has(id)) incomplete('验收项重复 ' + id);
    keys.add(id);
    targets.push({ metric, id, description: required(description, id), caseId: required(caseId, '验收用例'), functionId });
  }
  if (work.gameProjectRef) {
    const gdd = readGameRequirements(repo, work);
    basis.gameplay = gameFacts(gdd, add, frozen);
    const project = readJson(repo, work.gameProjectRef.path);
    const product = source(repo, project.gameStageRefs[2], '玩法和试玩结论');
    const technology = source(repo, project.gameStageRefs[3], '技术方案与模块分工');
    Object.assign(basis, { product: product.productRef, playtest: product.approval.cardDecisionRef,
      gameLoop: product.gameLoop, architecture: technology.architectureRef });
    for (const [id, row] of currentGameContentPlan(repo, work).first) {
      add('paths', 'first:' + id, [row.module, row.category, row.unlock].join(' · '), row.caseId);
    }
  }
  const global = plan.dataLayer?.globalData?.foundationWorkItemPath ??
    (work.foundationVisualRef && source(repo, work.foundationVisualRef, '基础工程来源').foundationWorkItemPath);
  if (global) {
    const foundation = readJson(repo, global);
    if (foundation.projectId !== work.projectId || foundation.stack !== work.stack) incomplete('共享能力来源不属于本项目');
    if (foundation.globalDataRef) {
      readReferenced(repo, foundation.globalDataRef, '全局实体及共享能力');
      basis.globalData = foundation.globalDataRef;
    }
  }
  productionTargets(readBoundProductionScope(repo, work), add, paths);
  // 正式采纳与未来储备沿用 V0 唯一交接口径，不把暂缓或需上游裁决的建议塞进本版。
  basis.handoff = handoff({ project: readRoundScope(repo, work, 'project').view, module: readRoundScope(repo, work, 'module').view });
  for (const row of basis.handoff) add('paths', row.scope + '-proposal:' + row.id, row.design ?? row.title);
  const changes = new Map();
  for (const row of work.moduleChanges ?? []) {
    if (row.phase === 'V1' && (['pending', 'effective'].includes(row.status) ||
      (row.status === 'superseded' && row.acceptanceRef))) changes.set(row.object, row);
  }
  for (const row of changes.values()) {
    for (const [i, text] of row.verification.entries()) add('paths', 'change:' + row.id + ':' + i, row.after + ' · ' + text);
  }
  const functions = new Map();
  for (const entry of plan.entries ?? []) {
    if (entry.kind === 'element') continue;
    const id = required(entry.id, '方案编号');
    if (entry.kind === 'function') {
      if (functions.has(id)) incomplete('重复功能 ' + id);
      functions.set(id, entry);
    }
    add(entry.kind === 'state' || entry.kind === 'transition' ? 'states' : 'paths', entry.kind + ':' + id,
      required(entry.acceptance, id + ' 验收条件'), entry.requirementId, entry.kind === 'function' ? id : undefined);
  }
  for (const flow of plan.rules?.flows ?? []) {
    const id = 'flow:' + flow.id;
    add('paths', id, flow.stepIds.join(' → '));
    paths.push({ id, checks: flow.stepIds.map(step => 'step:' + step) });
  }
  for (const dependency of plan.dependencies ?? []) add('links', 'dependency:' + dependency, dependency);
  for (const record of plan.dataLayer?.records ?? []) {
    if (record.persistence && !/^(?:无|不持久化|仅内存|不存档)$/u.test(record.persistence)) add('recovery', 'restore:' + record.id, record.persistence);
  }
  const extras = new Map();
  for (const row of spec.features ?? []) {
    const id = required(row.id, '功能编号');
    if (extras.has(id)) incomplete('功能重复 ' + id);
    extras.set(id, row);
  }
  const combinations = [...(basis.gameplay?.combinations ?? []), ...(plan.rules?.combinations ?? []), ...(spec.combinations ?? [])];
  basis.members = participants(repo, work, previous);
  includeParticipants(basis.members, functions, extras, add, combinations);
  const all = new Set([...functions.keys(), ...frozen.keys(), ...extras.keys()]);
  if (!functions.size || !all.size) incomplete('缺少实际功能方案');
  const features = [];
  for (const id of all) {
    const entry = functions.get(id), row = { ...extras.get(id), ...frozen.get(id) };
    if (!Array.isArray(row.related ?? [])) incomplete(id + ' 关联功能必须是编号数组');
    const related = new Set([...(row.related ?? []), ...(extras.get(id)?.related ?? [])]);
    for (const impact of entry?.design?.impacts ?? []) if (impact.kind === 'function') related.add(impact.id);
    for (const other of related) {
      if (id === other || !all.has(other)) incomplete('无效的关联功能 ' + other);
      add('links', 'link:' + id + '→' + other, id + ' → ' + other, undefined, id);
    }
    const flow = plan.rules?.flows?.find(item => item.functionIds.includes(id));
    const step = plan.entries.find(item => item.kind === 'step' && flow?.stepIds.includes(item.id));
    const feature = { id, name: row.name ?? entry?.description, system: row.system ?? plan.objectId ?? work.workItemId,
      core: row.core ?? true, entry: row.entry ?? step?.description, operation: row.operation ?? entry?.trigger,
      prerequisite: row.prerequisite ?? flow?.initialStateIds?.join(' / '),
      trigger: entry?.trigger ?? row.trigger, change: entry?.resolution ?? row.change, input: row.input ?? entry?.trigger,
      output: row.output ?? entry?.design?.feedback, related: [...related], success: entry?.acceptance ?? row.success,
      failure: row.failure ?? entry?.design?.boundary, recovery: row.recovery ?? entry?.design?.recovery };
    if (typeof feature.core !== 'boolean') incomplete(id + ' 核心玩法属性无效');
    // 没有独立失败态时仍须验证中断、恢复或返回下一轮，不由填报者选择豁免。
    for (const [key, value] of Object.entries(feature)) if (!['core', 'related'].includes(key)) required(value, id + '.' + key);
    if (!keys.has('function:' + id)) add('paths', 'function:' + id, feature.success, undefined, id);
    // 无独立失败只能取自签署的条件及具体理由。仍须验证实际结果与下一轮入口。
    if (!/^无独立失败[：:]\s*\S+/u.test(frozen.get(id)?.failure ?? '')) {
      add('recovery', 'retry:' + id, feature.failure + ' → ' + feature.recovery, undefined, id);
    }
    features.push(feature);
  }
  if (!features.some(row => row.core)) incomplete('没有核心玩法');
  for (const combo of combinations) {
    if (!Array.isArray(combo.functionIds) || new Set(combo.functionIds).size < 2 || combo.functionIds.some(id => !all.has(id))) {
      incomplete('无效的机制组合 ' + combo.id);
    }
    const id = 'combination:' + required(combo.id, '机制组合编号');
    add('combinations', id, combo.functionIds.join(' + '), combo.caseId);
    paths.push({ id, functions: combo.functionIds, unordered: true });
  }
  // 独立玩法可有多条真实循环，分支与互斥结果无需强行塞进同一次游玩。
  const planned = spec.loops ?? (basis.gameplay?.routes.length ? [] : plan.rules?.flows?.map(flow => flow.functionIds) ?? []);
  const loops = [...(basis.gameplay?.routes ?? [])];
  for (const loop of planned) if (!loops.some(row => JSON.stringify(row) === JSON.stringify(loop))) loops.push(loop);
  if (!Array.isArray(loops) || !loops.length || loops.some(loop =>
    !Array.isArray(loop) || !loop.length || loop.some(id => !all.has(id)))) incomplete('请按玩家正常操作填写 grayboxScope.loops');
  const reached = new Set(loops.flat());
  if (features.some(row => !reached.has(row.id))) incomplete('正常循环遗漏功能 ' + features.filter(row => !reached.has(row.id)).map(row => row.id));
  const systems = new Map(features.map(row => [row.id, row.system]));
  for (const [i, loop] of loops.entries()) {
    for (let j = 1; j < loop.length; j++) {
      if (systems.get(loop[j - 1]) !== systems.get(loop[j])) add('links', 'handoff:' + i + ':' + j,
        loop[j - 1] + ' → ' + loop[j], undefined, loop[j]);
    }
  }
  const scope = { basis, features, targets, paths, loops };
  // 运行报告的版本字段有长度限制。轮次由本批快照决定，不把全部目标编码到每一份报告中。
  const round = previous ? Number(previous.scopeVersion) + (sameScope(previous.snapshot, scope) ? 0 : 1) : 1;
  if (!Number.isSafeInteger(round) || round < 1) incomplete('灰盒制作前清单的范围轮次无效');
  return { ...scope, scopeVersion: String(round) };
}

/** 不随运行材料和 reviewId 换名，更换局部清单不会清除前一稿已经形成的分母。 */
function scopePath(work) {
  const key = recordKey(work.projectId, work.stack, work.workItemId, work.productionBatchId);
  return reviewStageRoot(work, 'V1') + '/graybox-scope-' + recordPath(key) + '.json';
}

/** 一次推导只读取一次已保存的清单，历史协作者和版本计算共用该快照。 */
function readScope(repo, work) {
  const path = scopePath(work);
  if (!existsSync(repoPath(repo, path).absolute)) return;
  const saved = readJson(repo, path, '灰盒制作前清单');
  const snapshot = saved?.snapshot;
  if (typeof saved?.scopeVersion !== 'string' || !/^[1-9]\d*$/u.test(saved.scopeVersion)
    || !Array.isArray(snapshot?.basis?.members) || !['features', 'targets', 'loops', 'paths'].every(key => Array.isArray(snapshot[key]))) {
    incomplete('灰盒制作前清单的范围或轮次无效');
  }
  return saved;
}

/** 比较实际验收条件与来源，说明文字及协作方案中未参与验收的字段不要求复测。 */
function sameScope(previous, current) {
  /** 协作功能、用例和用户采纳项均已展开到验收目标，保留各成员的项目归属即可。 */
  function coverage({ basis, features, targets, loops, paths }) {
    const { objective, members, handoff, gameplay, ...sources } = basis;
    return { sources, members: members.map(({ path, workItemId }) => ({ path, workItemId })), features, targets, loops, paths };
  }
  // 内存中的可选字段可能为 undefined，落盘后应按相同的 JSON 语义比较。
  return isDeepStrictEqual(coverage(previous), JSON.parse(JSON.stringify(coverage(current))));
}

/** 保留原始功能、用例、组合与操作路径。真实缩减须先在上游重新确认范围，或通过正式变更重新开批。 */
export async function freezeGrayboxScope(repo, work, scope) {
  if ((work.visual?.stage ?? work.moduleStage) !== 'V1') incomplete('历史版本只能回查，请在 V1 冻结新范围');
  const path = scopePath(work);
  const { scopeVersion, basis, features, targets, loops, paths } = scope;
  const snapshot = { basis, features, targets, paths, loops };
  const old = readScope(repo, work);
  if (old) {
    if (sameScope(old.snapshot, snapshot)) return false;
    // 同轮只可增加项或细化内容，循环允许插入步骤，不能压缩、乱序或丢失关键组合。
    const checks = new Set(targets.map(row => JSON.stringify([row.metric, row.id, row.caseId])));
    const ids = new Map(features.map(row => [row.id, row]));
    if (old.snapshot.loops.length > loops.length || old.snapshot.features.some(row => !ids.has(row.id) || row.core && !ids.get(row.id).core)
      || old.snapshot.targets.some(row => !checks.has(JSON.stringify([row.metric, row.id, row.caseId])))
      || old.snapshot.paths.some(row => !paths.some(current => JSON.stringify(row) === JSON.stringify(current)))
      || old.snapshot.loops.some(loop => !loops.some(current => {
        let index = 0;
        for (const id of current) if (id === loop[index]) index++;
        return index === loop.length;
      }))) incomplete('禁止缩减已冻结功能、验收用例或关键路径，请恢复遗漏项或重新确认需求变更');
  }
  // 写入时仍以磁盘上的当前轮次为准，防止旧预览覆盖后生成的范围。
  if (scopeVersion !== String(Number(old?.scopeVersion ?? 0) + 1)) incomplete('清单轮次已变化，请重新读取当前范围');
  await atomicWriteJson(repo, path, { scopeVersion, snapshot });
  return true;
}

/** 实测、送审和回放均对照制作前快照，拒绝边交卷边定义验收范围。 */
export function assertFrozenGrayboxScope(repo, work, scope) {
  const old = readScope(repo, work);
  if (!old) incomplete('请先执行 graybox-checklist 冻结本版覆盖清单');
  const current = scope ?? buildScope(repo, work, old);
  if (old.scopeVersion !== current.scopeVersion || (scope && !sameScope(old.snapshot, scope))) {
    incomplete('已确认要求发生变化，请重新执行 graybox-checklist 并复测');
  }
  return current;
}
