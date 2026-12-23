import { WorkflowError } from './io.mjs';
import { checkedInlineText } from './project-review-storage.mjs';
import { readReferenced } from './stage5-review-records.mjs';
import { assertModuleDecision } from './stage5-review-validation.mjs';
import { selectedFigmaCandidate } from './figma-app-contract.mjs';
import { previewVisualResearch } from './visual-research.mjs';
import { getWorkGameCamera, getWorkLanguages } from './work-source.mjs';
import { publishedModuleEntities } from './module-shared-data.mjs';

/** 读取与摘要核验同一份字节，允许已签署的 Markdown 原稿带 UTF-8 BOM。 */
function frozenText(repo, ref, label) {
  return readReferenced(repo, ref, label, 32 * 1024 * 1024).bytes.toString('utf8').replace(/^\uFEFF/u, '');
}

/** 只对需要提取章节的冻结清单解码，正文和设计说明保留原格式。 */
function frozenJson(repo, ref, label) {
  const text = frozenText(repo, ref, label);
  try { return JSON.parse(text); }
  catch { throw new WorkflowError(label + '不是有效 JSON'); }
}

/** 内联立项稿只有内容摘要，项目绑定身份另列，不把二者混为文件引用。 */
function citation(ref) {
  return `\`${ref.path ?? '卡片内联正文'}\` · SHA-256 \`${ref.sha256}\``;
}

/** 游戏阶段记录指向原件，产品项目则直接登记卡片决定，交互原型不能替代 PRD。 */
function projectOriginal(repo, game, { stage, ref }) {
  if (!ref) return '本项目未登记该阶段原稿。';
  const record = frozenJson(repo, ref, '阶段 ' + stage + ' 确认记录');
  const original = game ? [record.conceptRef, record.productRef, record.architectureRef][stage - 1]
    : stage === 2 && record.reviewRef ? record.reviewRef : record.targetRef;
  let text;
  if (original?.inline) {
    const card = game ? frozenJson(repo, (record.finalApproval ?? record.approval).cardDecisionRef, '立项决定') : record;
    text = checkedInlineText(original, card.inlineText);
  } else text = frozenText(repo, original, '阶段 ' + stage + ' 原稿');
  return ['原件 ' + citation(original), '确认记录 ' + citation(ref), text].join('\n\n');
}

/** 常用字段以业务名称显示，保留专业领域自定义的原始字段名。 */
const labels = {
  name: '名称', id: '标识', type: '类型', kind: '类别', meaning: '含义', identity: '唯一标识', owner: '所有者',
  source: '来源', access: '访问方式', persistence: '持久化', lifecycle: '生命周期', verification: '验证',
  consumers: '消费者', fields: '字段', description: '说明', acceptance: '验收', requirementId: '需求',
  trigger: '触发条件', resolution: '处理结果', design: '规则设计', feedback: '反馈', impacts: '影响',
  basis: '依据', boundary: '边界', effect: '效果', command: '验证命令', functionIds: '功能', operation: '操作',
  shared: '共用逻辑', changes: '可变项', sources: '输入来源', samples: '样例', dependencies: '依赖', review: '复核',
  stateIds: '状态', dependsOn: '前置组', art: '美术要求', color: '颜色', target: '目标', feedbackEvents: '反馈事件',
  primaryTask: '主要任务', targetUsers: '目标用户', context: '使用场景', keyStates: '关键状态', realContent: '实际内容',
  platformConstraints: '平台约束', hardConstraints: '硬性约束', explorationSpace: '探索范围', variables: '设计变量',
};

/** 按原顺序展开分层合同，避免把多字段实体压成一行 JSON 或丢掉嵌套类型。 */
function details(value, indent = '') {
  const lines = [];
  for (const [key, item] of Object.entries(value)) {
    if (item == null) continue;
    const name = Array.isArray(value) ? String(Number(key) + 1) : labels[key] ?? key;
    const prefix = indent + '- **' + name + '**';
    if (typeof item === 'object') {
      if (!Object.keys(item).length) continue;
      if (Array.isArray(item) && item.every(entry => typeof entry === 'string')) lines.push(prefix + '　' + item.join('、'));
      else lines.push(prefix, details(item, indent + '  '));
    } else lines.push(prefix + '　' + String(item).replaceAll('\n', '\n' + indent + '  '));
  }
  return lines.join('\n');
}

/** 每个实体按定义方及字段展开，共享实体带上供消费模块核对的版本。 */
function entity(title, record, sha256) {
  const { name, id, ...contract } = record;
  return [`#### ${title} · ${name ?? id}${name ? ' (' + id + ')' : ''}`,
    sha256 && '实体摘要 `' + sha256 + '`', details(contract)].filter(Boolean).join('\n\n');
}

/** 阶段 3 的数据草案不代表最终契约，字段和空清单理由均取自阶段 4。 */
function foundationData(repo, ref) {
  if (!ref) return '没有已绑定的全局数据清单，仅列出已知模块数据。';
  const { dataLayer, checkedFlows } = frozenJson(repo, ref, '阶段 4 全局数据清单');
  return ['原件 ' + citation(ref), dataLayer.noDataReason, '### 已核对的数据流', details(checkedFlows),
    ...dataLayer.records.map(row => entity('全局实体', row))].filter(Boolean).join('\n\n');
}

/** 仅投影用户选定的方向，组合稿、三维方向文档与图片任务书分别保留各自的来源。 */
function visualBaseline(repo, { route, ref }) {
  const baseline = frozenJson(repo, ref, '全局视觉基线');
  const parts = ['### ' + route + ' · ' + baseline.baselineId, '原件 ' + citation(ref)];
  if (baseline.directionRef) {
    const direction = baseline.directionRef;
    parts.push('三维方向 ' + citation(direction));
    if (/\.(?:md|txt|markdown)$/iu.test(direction.path)) parts.push(frozenText(repo, direction, '三维方向'));
    else if (/\.json$/iu.test(direction.path)) parts.push(details(frozenJson(repo, direction, '三维方向')));
  } else {
    const chosen = selectedFigmaCandidate(baseline);
    parts.push('选定稿 `' + chosen.candidateId + '` · `' + chosen.path + '`');
    const source = chosen.visualSourceRef && frozenJson(repo, chosen.visualSourceRef, '选定稿来源');
    const snapshot = chosen.figmaSnapshotRef && frozenJson(repo, chosen.figmaSnapshotRef, '选定稿设计快照');
    const brief = source?.briefRef ?? snapshot?.briefRef;
    if (brief) parts.push('设计任务书 ' + citation(brief), details(frozenJson(repo, brief, '设计任务书')));
    if (snapshot?.variables) parts.push(details({ variables: snapshot.variables }));
  }
  if (baseline.visualResearchRef) {
    const { entries } = previewVisualResearch(repo, baseline);
    parts.push('#### 调研依据', entries.map(item => `- **${item.label}**　${item.summary}（${item.source}）`).join('\n'));
  }
  return parts.join('\n\n');
}

/** 只读基础视觉清单中的正式路线，不从目录中搜集候选稿。 */
function foundationDesign(repo, ref) {
  if (!ref) return '没有已绑定的基础视觉清单，仅列出已知模块设计。';
  const { baselines } = frozenJson(repo, ref, '基础视觉冻结清单');
  return ['清单 ' + citation(ref), ...baselines.map(entry => visualBaseline(repo, entry))].join('\n\n');
}

/** 已批准的 V1 说明模块行为、接口依赖与业务实体，工程命令留在架构文档。 */
function moduleSections(repo, input, product) {
  const { source, summary, plan, effective } = input;
  const sections = { [product]: [], architecture: [], dataDictionary: [], design: [] };
  const data = sections.dataDictionary;
  const shared = effective.some(row => row.kind === 'shared-new') ? publishedModuleEntities(repo, source) : [];
  for (const { record, sha256 } of shared) data.push(entity('模块共享实体', record, sha256));
  if (!plan) return sections;
  sections[product].push(plan.purpose ?? source.objective);
  for (const { id, kind, command, ...entry } of plan.entries) {
    sections[product].push(`#### ${kind} · ${id}`, details(entry));
    sections.architecture.push(`- ${kind} · ${id}（${entry.requirementId}）　\`${command}\``);
  }
  if (plan.rules) sections[product].push('#### 业务流程与组合规则', details(plan.rules));
  sections.architecture.push(details({ dependencies: plan.dependencies, 生产分析: plan.productionAnalysis, 挂载层: source.gameMount }));
  const layer = plan.dataLayer;
  if (layer) {
    data.push(layer.noDataReason, details({ 引用全局实体: layer.globalData, 引用其他模块: layer.moduleData }));
    for (const record of layer.records ?? []) {
      if (!shared.some(item => item.id === record.id)) data.push(entity('模块实体', record));
    }
  }
  // 精确复核本轮 V4，避免将返修中尚未验收的 V2 设计写入当前规范。
  if (source.visual && source.moduleAcceptanceRef && !summary.pending) {
    assertModuleDecision(repo, source, 'V4', 'runtime-acceptance', source.moduleAcceptanceRef);
    const groups = frozenJson(repo, source.productionGroupsRef, '已验收生产分组');
    sections.design.push('生产分组 ' + citation(source.productionGroupsRef),
      details({ 设计路线: source.visual.designRoute, 游戏风格: groups.gameStyle, 分组: groups.groups, 状态映射: groups.states }));
    const brief = groups.visualTarget?.briefRef;
    if (brief) sections.design.push('设计简报 ' + citation(brief), details(frozenJson(repo, brief, '设计简报')));
  }
  return sections;
}

/** 当前值单独列示，旧值只用于定位被替换的基线条款。 */
function effectiveRule(row) {
  return [`#### ${row.object} · ${row.id}（${row.kind}）`, '**当前规则**　' + row.after,
    '- 取代原约定　' + row.before, '- 来源　' + row.source + ' · ' + row.reason,
    row.entityId && '- 关联实体　' + row.entityId, row.consumers.length && '- 消费者　' + row.consumers.join('、'),
    '- 验证　' + row.verification.join('、'), '- 修订 ' + row.revision + '　' + citation(row.archiveRef),
    '- V4 验收　' + citation(row.acceptanceRef)].filter(Boolean).join('\n');
}

/** 输出独立可读的四份文档，同一对象的业务决定和工程接入在各自文档中交叉标明。 */
export function currentDocuments(repo, work, baseline, inputs, documents) {
  const product = documents.GDD ? 'GDD' : 'PRD';
  const titles = { [product]: product === 'GDD' ? '游戏设计文档 GDD' : '产品需求文档 PRD',
    architecture: '技术架构', dataDictionary: '数据字典', design: '视觉规范' };
  const { projectRef, stages, foundation } = baseline;
  const camera = getWorkGameCamera(work);
  const languages = getWorkLanguages(work);
  const originals = { [product]: [], architecture: [], dataDictionary: [], design: [] };
  for (const stage of stages ?? []) {
    const title = ['立项构想', product + ' 原稿', '技术方案原稿'][stage.stage - 1];
    originals[stage.stage === 3 ? 'architecture' : product].push('## 阶段 ' + stage.stage + ' · ' + title,
      projectOriginal(repo, product === 'GDD', stage));
  }
  if (languages.length) originals[product].push('支持语言　' + languages.join('、'));
  if (camera) originals.design.push('## 已确认游戏视角', details(camera));
  originals.dataDictionary.push('## 阶段 4 · 全局数据', foundationData(repo, foundation?.globalDataRef));
  originals.design.push('## 阶段 4 · 全局视觉', foundationDesign(repo, foundation?.foundationVisualRef));
  const sections = inputs.map(input => moduleSections(repo, input, product));
  const output = {};
  for (const [key, title] of Object.entries(titles)) {
    const lines = ['# 当前版 · ' + title, `项目 \`${work.projectId}\` · 技术栈 \`${work.stack}\``,
      projectRef ? `项目来源 \`${projectRef.path}\` · 批准版本 \`${projectRef.sha256}\`` : '未登记项目基线，仅汇总已知范围。',
      foundation && '基础工程 `' + foundation.path + '`',
      '同一模块和批次内，已验收的当前规则优先于对应的原稿条款。其余条款沿用冻结原件，其他模块的同名对象单独解释。',
      ...originals[key], '## 阶段 5 · 模块与批次'];
    let count = 0;
    for (const [i, { summary, effective }] of inputs.entries()) {
      const rows = documents[key === 'architecture' ? 'engineering' : key].filter(row => row.workItemPath === summary.workItemPath);
      if (key === 'architecture') rows.push(...effective.filter(row => ['new-module', 'shared-new'].includes(row.kind)));
      const body = sections[i][key].filter(Boolean);
      if (!body.length && !rows.length) continue;
      count++;
      lines.push(`### ${summary.workItemId} · ${summary.batchId ? '批次 ' + summary.batchId : '独立工作项'}`,
        '工作项 `' + summary.workItemPath + '`', summary.modulePlanRef && '已确认方案 ' + citation(summary.modulePlanRef),
        ...body, ...rows.map(effectiveRule));
    }
    if (!count) lines.push('本版暂无该类已确认方案或已验收增量。');
    output[key] = lines.filter(Boolean).join('\n\n') + '\n';
  }
  return output;
}
