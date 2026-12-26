import { isDeepStrictEqual } from 'node:util';
import { WorkflowError } from './io.mjs';
import { checkedInlineText } from './project-review-storage.mjs';
import { readReferenced } from './stage5-review-records.mjs';
import { assertModuleDecision } from './stage5-review-validation.mjs';
import { selectedFigmaCandidate } from './figma-app-contract.mjs';
import { previewVisualResearch } from './visual-research.mjs';
import { getWorkChannels, getWorkGameCamera, getWorkLanguages } from './work-source.mjs';
import { boundExpansion, expansionMarkdown } from './product-expansion-record.mjs';
import { publishedModuleEntities } from './module-shared-data.mjs';
import { workshopMarkdownBodyLines, workshopMarkdownHeadingRanges, workshopMarkdownTables } from './app-workshop-markdown.mjs';
import { currentFoundationEntities } from './foundation-data.mjs';
import { STAGE2_MONETIZATION_OPTIONS } from './constants.mjs';
import { effectiveMonetizationScope } from './monetization-assessment.mjs';
import { currentProductionAnalysis } from './production-analysis.mjs';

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

/** 仅替换唯一匹配的正文条款。短数值、同名条目和示例代码不能用全局字符串替换。 */
function currentClauses(text, stage, inputs, applied) {
  const original = workshopMarkdownBodyLines(text);
  const lines = text.split(/\r?\n/u);
  const matches = new Map();
  for (const { source, effective } of inputs) {
    for (const row of effective) {
      if (({ goal: 1, product: 2, feature: 2, decision: 2, architecture: 3, foundation: 3 })[row.kind] !== stage) continue;
      // 多轮替代仍要定位首版条款，归档中的中间值不在正文中重复展示。
      const prior = new Set(source.moduleChanges.filter(item => item.object === row.object
        && item.revision <= row.revision && item.status !== 'rejected').map(item => item.before));
      const indexes = original.flatMap((line, i) => prior.has(line.trim().replace(/^[-*+]\s+/u, '')) ? [i] : []);
      if (indexes.length !== 1) continue;
      const [i] = indexes;
      matches.set(i, matches.has(i) ? null : row);
    }
  }
  for (const [i, row] of matches) {
    if (!row) continue;
    lines[i] = lines[i].match(/^\s*(?:[-*+]\s+)?/u)[0] + row.after + (row.status === 'pending' ? '（待验证）' : '');
    applied.add(row.archiveRef.sha256 + '/' + row.id);
  }
  return lines.join(text.includes('\r\n') ? '\r\n' : '\n');
}

/** 保持盈利表的业务列和原有 Markdown 结构，单元格中的换行和竖线不扩展行列。 */
function tableRow(cells) {
  return '| ' + cells.map(value => String(value ?? '').replace(/\r?\n/gu, ' ').replaceAll('|', '\\|')).join(' | ') + ' |';
}

/** 产品章和模块校验使用同一渠道结果，退役或被替代的旧机会不再作为现行条款显示。 */
function currentProductScope(repo, text, work, inputs) {
  // 新 V1 尚未冻结时仍展示上一方案。其历史必须从同一快照追溯，防止同一机会被重放两次。
  const sources = inputs.filter(({ plan, planSource }) => plan?.monetizationAssessment
      && (plan.monetizationAssessment.changes || planSource.moduleIncrementRef))
    .map(({ planSource: source, plan, summary }) => ({ owner: source.visual?.objectId ?? source.workItemId, source, plan, pending: summary.pending }));
  if (!sources.length) return text;
  const channels = effectiveMonetizationScope(work, sources, repo);
  const original = getWorkChannels(work);
  if (!channels || isDeepStrictEqual(channels, original)) return text;
  const headings = workshopMarkdownHeadingRanges(text);
  const section = headings.findIndex(heading => heading.title === '首版范围与产品决定');
  if (section < 0) return text;
  const lines = text.split(/\r?\n/u);
  const from = headings[section].end, to = headings[section + 1]?.start ?? lines.length;
  const chapter = lines.slice(from, to).join('\n');
  const body = workshopMarkdownBodyLines(chapter);
  const tables = workshopMarkdownTables(chapter);
  const names = { rewarded: '激励视频', interstitial: '插页', banner: 'Banner 横幅', purchase: '内购', 'paid-download': '付费下载' };
  const decisions = { adopted: '采用', deferred: '暂缓', 'not-applicable': '不适用' };
  const states = { simulated: '本版模拟', live: '本版真实接入', deferred: '暂缓', inapplicable: '不适用' };
  const updated = [];
  const changes = sources.flatMap(({ plan }) => plan.monetizationAssessment.changes ?? []);
  const permissions = changes.filter(change => change.userDecision);
  const categories = ['机会编号'];
  for (const [channel, entry] of channels) {
    const before = original.get(channel);
    if (entry.mode !== before.mode || entry.promise !== before.promise || entry.ads !== before.ads) categories.push('本版模式');
    if (!isDeepStrictEqual(entry.formats, before.formats)) categories.push('形式');
  }
  // 只重排产品范围章中受影响的正式表格。其他表格、插图、代码示例和章节顺序原样保留。
  const replaced = new Set();
  for (const [header, ...rows] of tables) {
    if (header[0] !== '版本与渠道' || !categories.includes(header[1])) continue;
    const at = body.findIndex((line, i) => !replaced.has(i) && line.includes('|')
      && header.every(column => line.includes(column)) && /^\s*\|?\s*:?-+/u.test(body[i + 1]));
    if (at >= 0) for (let i = at; i < at + rows.length + 2; i++) replaced.add(i);
  }
  const scope = [], formats = [], opportunities = [];
  const originalFormats = tables.filter(([head]) => head[0] === '版本与渠道' && head[1] === '形式').flatMap(([, ...rows]) => rows);
  for (const [channel, entry] of channels) {
    const selection = permissions.find(row => row.channel === channel);
    const mode = entry.mode === 'hybrid' && !entry.ads ? '混合（不含广告）' : STAGE2_MONETIZATION_OPTIONS.find(row => row.id === entry.mode)?.label;
    scope.push([channel, mode, entry.promise]);
    for (const [format, status] of entry.formats) {
      const name = names[format] ?? format;
      const old = originalFormats.find(row => row[0] === channel && row[1] === name && row[2] === states[status]);
      const adopted = [...entry.opportunities.values()].find(row => row.format === format && row.decision === 'adopted');
      formats.push(old ?? [channel, name, states[status], selection?.reason ?? adopted?.reason, adopted?.owner]);
    }
    for (const row of entry.opportunities.values()) {
      opportunities.push([channel, row.id, row.scenario, row.value, names[row.format] ?? row.format,
        decisions[row.decision], row.owner, row.reason, row.reviewWhen]);
    }
  }
  if (sources.some(source => source.pending)) updated.push('本轮盈利调整待验证。', '');
  for (const [header, rows] of [
    [['版本与渠道', '本版模式', '免费或已购承诺'], scope],
    [['版本与渠道', '形式', '处理状态', '选择依据与不打断的任务', '复核条件或对应模块'], formats],
    [['版本与渠道', '机会编号', '用户场景', '额外价值', '形式', '处理决定', '负责模块', '取舍依据', '复核条件'], opportunities],
  ]) {
    if (!categories.includes(header[1]) || !rows.length) continue;
    updated.push(tableRow(header), tableRow(header.map(() => '---')), ...rows.map(tableRow), '');
  }
  const kept = lines.slice(from, to).filter((_, i) => !replaced.has(i));
  lines.splice(from, to - from, ...kept, '', ...updated);
  return lines.join(text.includes('\r\n') ? '\r\n' : '\n');
}

/** 游戏阶段记录指向原件，产品项目则直接登记卡片决定，交互原型不能替代 PRD。 */
function projectOriginal(repo, game, { stage, ref }, inputs, applied, work) {
  if (!ref) return '本项目未登记该阶段原稿。';
  const record = frozenJson(repo, ref, '阶段 ' + stage + ' 确认记录');
  const original = game ? [record.conceptRef, record.productRef, record.architectureRef][stage - 1]
    : stage === 2 && record.reviewRef ? record.reviewRef : record.targetRef;
  let text;
  if (original?.inline) {
    const card = game ? frozenJson(repo, (record.finalApproval ?? record.approval).cardDecisionRef, '立项决定') : record;
    text = checkedInlineText(original, card.inlineText);
  } else text = frozenText(repo, original, '阶段 ' + stage + ' 原稿');
  if (inputs.some(item => item.effective.length)) text = currentClauses(text, stage, inputs, applied);
  if (stage === 2) text = currentProductScope(repo, text, work, inputs);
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
  opportunityId: '机会编号', placementId: '点位编号', scenario: '用户场景', value: '额外价值', decision: '处理决定',
  channel: '版本与渠道', format: '形式', delivery: '接入范围', functionId: '关联功能', benefit: '权益', fallback: '失败回退',
  benefitDisposition: '原权益处置', eligibility: '领取条件', exceptionCase: '异常用例', reason: '依据', reviewWhen: '复核条件',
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
function foundationData(repo, foundation, inputs) {
  const ref = foundation?.globalDataRef;
  if (!ref) return '没有已绑定的全局数据清单，仅列出已知模块数据。';
  const plan = frozenJson(repo, ref, '阶段 4 全局数据清单');
  const records = currentFoundationEntities(repo, foundation.path, plan, inputs);
  return ['原件 ' + citation(ref), !records.length && plan.dataLayer.noDataReason, '### 已核对的数据流', details(plan.checkedFlows),
    ...records.map(({ record, sha256 }) => entity('全局实体', record, sha256))].filter(Boolean).join('\n\n');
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

/** 架构正文和 V0 共用同一版投影。方案尚未冻结时也要交接已登记的变化和复验要求。 */
function architectureAnalysis(repo, { source, plan }, engineering, options) {
  const { delta, rows } = currentProductionAnalysis(repo, source, plan, options);
  if (!delta) return plan && details({ dependencies: plan.dependencies, 生产分析: plan.productionAnalysis, 挂载层: source.gameMount });
  // 无视觉模块可只提供功能编号，按方案顺序定位，不把内部编号和已移除的功能带入分析。
  const names = new Map(plan?.entries.filter(entry => entry.kind === 'function')
    .map((entry, i) => [entry.id, entry.name || entry.title || entry.description || entry.trigger || '功能 ' + (i + 1)]));
  const parts = [details({ dependencies: plan?.dependencies, 挂载层: source.gameMount }), '#### V0 生产分析'];
  if (delta.removedIds.length) parts.push(`已移除 ${delta.removedIds.length} 项功能。`);
  if (delta.unmappedCount) parts.push(`有 ${delta.unmappedCount} 项变化尚未关联具体功能。`);
  // 下方工程条款已有完整规则和验证，阶段 3 原位更新的条款也不在这里重复展开。
  const rules = new Set(engineering.map(row => row.after));
  const checks = new Set(engineering.flatMap(row => row.verification));
  const dependencies = new Set(plan?.dependencies ?? []);
  /** 只对完整条目去重，避免短词匹配截断业务说明。 */
  function additions(values, known) {
    const extra = [...new Set(values)].filter(value => !known.has(value));
    for (const value of extra) known.add(value);
    return extra;
  }
  for (const [status, count] of [['pending', delta.pendingCount], ['effective', delta.effectiveCount]]) {
    const items = delta.items.filter(item => item.status === status);
    if (!items.length) continue;
    const functions = new Set(items.flatMap(item => item.functionIds).map(id => names.get(id)).filter(Boolean));
    const changes = additions(items.map(item => item.after), rules);
    const links = additions(items.flatMap(item => item.dependencies), dependencies);
    const verification = additions(items.flatMap(item => item.verification), checks);
    parts.push(`**${status === 'pending' ? '待验证' : '已交付'} · ${count} 项变化**`,
      details({ 当前变化: changes, 受影响功能: [...functions], 生产依赖: links, 复验要点: verification }));
  }
  // 投影行已合并最新变化。下方保留原操作、样本等上下文，已按状态列出的增量不再逐行重复。
  const affected = new Set(delta.items.flatMap(item => item.functionIds));
  const analysis = rows.map(({ functionIds, ...row }) => {
    if (functionIds.some(id => affected.has(id))) {
      if (rules.has(row.operation)) delete row.operation;
      delete row.changes;
      row.dependencies = row.dependencies.split('；').filter(value => !dependencies.has(value)).join('；') || undefined;
      row.verification = row.verification.split('；').filter(value => !checks.has(value)).join('；') || undefined;
    }
    return { functionIds: functionIds.map(id => names.get(id)).filter(Boolean), ...row };
  });
  if (analysis.length) parts.push(details({ 生产分析: analysis }));
  return parts.filter(Boolean).join('\n\n');
}

/** 同一份模块方案投影行为、接口依赖、盈利点位与实体，工程命令留在架构文档。 */
function moduleSections(repo, input, product) {
  const { source, summary, plan, effective, designSource } = input;
  const sections = { [product]: [], architecture: [], dataDictionary: [], design: [] };
  const data = sections.dataDictionary;
  const shared = !summary.pending && effective.some(row => row.kind === 'shared-new') ? publishedModuleEntities(repo, source) : [];
  for (const { record, sha256 } of shared) data.push(entity('模块共享实体', record, sha256));
  if (!plan) return sections;
  const purpose = plan.purpose ?? source.objective;
  // 新完整方案尚未冻结时，已被本轮条款精确取代的旧目标不再和现行规则并列。
  if (!effective.some(row => row.before === purpose)) sections[product].push(purpose);
  for (const { id, kind, command, ...entry } of plan.entries) {
    sections[product].push(`#### ${kind} · ${id}`, details(entry));
    sections.architecture.push(`- ${kind} · ${id}（${entry.requirementId}）　\`${command}\``);
  }
  if (plan.rules) sections[product].push('#### 业务流程与组合规则', details(plan.rules));
  const opportunities = plan.monetizationAssessment?.opportunities ?? [];
  if (opportunities.length) {
    const points = new Map((plan.placements ?? []).map(point => [point.id, point]));
    sections[product].push('#### 盈利机会与点位', '负责模块　' + (source.visual?.objectId ?? source.workItemId));
    for (const row of opportunities) {
      sections[product].push(details({ ...row, 点位: points.get(row.placementId) }));
    }
  }
  for (const change of plan.monetizationAssessment?.changes ?? []) {
    if (change.benefitDisposition) sections[product].push(details({ channel: change.channel, benefitDisposition: change.benefitDisposition }));
  }
  const layer = plan.dataLayer;
  if (layer) {
    // 全局定义仅在数据字典主条目展开，引用保留来源、字段、用途及版本。
    const global = layer.globalData && { ...layer.globalData, records: layer.globalData.records.map(({ record, ...ref }) => ref) };
    data.push(layer.noDataReason, details({ 引用全局实体: global, 引用其他模块: layer.moduleData }));
    for (const record of layer.records ?? []) {
      const declared = effective.some(row => row.kind === 'shared-new' && row.entityId === record.id);
      if (!shared.some(item => item.id === record.id)) data.push(entity(declared ? '模块共享实体' : '模块实体', record));
    }
  }
  // 精确复核本轮 V4，避免将返修中尚未验收的 V2 设计写入当前规范。
  if (designSource.visual && (designSource.moduleAcceptanceRef || designSource.moduleVerificationRef)) {
    assertModuleDecision(repo, designSource, 'V4', 'runtime-acceptance', designSource.moduleAcceptanceRef);
    const groups = frozenJson(repo, designSource.productionGroupsRef, '已验收生产分组');
    sections.design.push('生产分组 ' + citation(designSource.productionGroupsRef),
      details({ 设计路线: designSource.visual.designRoute, 游戏风格: groups.gameStyle, 分组: groups.groups, 状态映射: groups.states }));
    const brief = groups.visualTarget?.briefRef;
    if (brief) sections.design.push('设计简报 ' + citation(brief), details(frozenJson(repo, brief, '设计简报')));
  }
  return sections;
}

/** 区分真实工程验证和人工验收，未交付条款只列复验要求，不生成验收引用。 */
function effectiveRule(repo, row, applied, receipts) {
  const ref = row.acceptanceRef;
  if (ref && !receipts.has(ref.sha256)) {
    const receipt = frozenJson(repo, ref, '模块增量验收');
    receipts.set(ref.sha256, receipt.kind === 'module-verification' ? '工程验证' : 'V4 人工验收');
  }
  const status = row.status === 'effective' ? '已交付' : row.failure ? '验证未通过' : '待验证';
  return [`#### ${row.object} · ${row.id}（${row.kind} · ${status}）`,
    !applied.has(row.archiveRef.sha256 + '/' + row.id) && '**当前规则**　' + row.after,
    row.failure && '- 未通过原因　' + row.failure, '- 来源　' + row.source + ' · ' + row.reason,
    row.entityId && '- 关联实体　' + row.entityId, row.consumers.length && '- 消费者　' + row.consumers.join('、'),
    '- 验证　' + row.verification.join('、'), '- 修订 ' + row.revision + '　' + citation(row.archiveRef),
    ref && '- ' + receipts.get(ref.sha256) + '　' + citation(ref)].filter(Boolean).join('\n');
}

/** 输出独立可读的四份文档，同一对象的业务决定和工程接入在各自文档中交叉标明。 */
export function currentDocuments(repo, work, baseline, inputs, documents, { working = false } = {}) {
  const product = documents.GDD ? 'GDD' : 'PRD';
  const titles = { [product]: product === 'GDD' ? '游戏设计文档 GDD' : '产品需求文档 PRD',
    architecture: '技术架构', dataDictionary: '数据字典', design: '视觉规范' };
  const { projectRef, stages, foundation } = baseline;
  const camera = getWorkGameCamera(work);
  const languages = getWorkLanguages(work);
  const originals = { [product]: [], architecture: [], dataDictionary: [], design: [] };
  const applied = new Set();
  const receipts = new Map();
  for (const stage of stages ?? []) {
    const title = ['立项构想', product, '技术方案'][stage.stage - 1];
    originals[stage.stage === 3 ? 'architecture' : product].push('## 阶段 ' + stage.stage + ' · ' + title,
      projectOriginal(repo, product === 'GDD', stage, inputs, applied, work));
  }
  // 原批准文档保持原样。工作版保留储备与能力边界，交付版不把储备列入实际承诺。
  const supplement = expansionMarkdown(boundExpansion(work), { planning: working });
  if (supplement) originals[product].push(supplement);
  if (languages.length) originals[product].push('支持语言　' + languages.join('、'));
  if (camera) originals.design.push('## 已确认游戏视角', details(camera));
  originals.dataDictionary.push('## 阶段 4 · 全局数据', foundationData(repo, foundation, inputs));
  originals.design.push('## 阶段 4 · 全局视觉', foundationDesign(repo, foundation?.foundationVisualRef));
  const sections = inputs.map(input => moduleSections(repo, input, product));
  // 关联模块必须来自同一版，避免交付版回读其他工作项的待验证变化。
  const analysisOptions = { working, sources: inputs.map(input => input.source) };
  const output = {};
  for (const [key, title] of Object.entries(titles)) {
    const lines = [(working ? '# 工作版 · ' : '# 交付版 · ') + title, `项目 \`${work.projectId}\` · 技术栈 \`${work.stack}\``,
      projectRef ? `项目来源 \`${projectRef.path}\` · 批准版本 \`${projectRef.sha256}\`` : '未登记项目基线，仅汇总已知范围。',
      foundation && '基础工程 `' + foundation.path + '`',
      working && '待验证或验证未通过的内容仅供本轮开发使用。交付以已验证版本为准。',
      ...originals[key], '## 阶段 5 · 模块与批次'];
    let count = 0;
    for (const [i, { summary, effective }] of inputs.entries()) {
      const rows = documents[key === 'architecture' ? 'engineering' : key].filter(row => row.workItemPath === summary.workItemPath);
      if (key === 'architecture') {
        rows.push(...effective.filter(row => ['new-module', 'shared-new'].includes(row.kind)));
        sections[i].architecture.push(architectureAnalysis(repo, inputs[i], rows, analysisOptions));
      }
      const body = sections[i][key].filter(Boolean);
      if (!body.length && !rows.length) continue;
      count++;
      lines.push(`### ${summary.workItemId} · ${summary.batchId ? '批次 ' + summary.batchId : '独立工作项'}`,
        '工作项 `' + summary.workItemPath + '`',
        summary.modulePlanRef && (summary.moduleIncrementRef ? '增量方案 ' : '已确认方案 ') + citation(summary.modulePlanRef),
        summary.pending && body.length ? (summary.failure ? '验证未通过　' + summary.failure : '本轮增量待验证') : '',
        ...body, ...rows.map(row => effectiveRule(repo, row, applied, receipts)));
    }
    if (!count) lines.push('本版暂无该类已确认方案或已验收增量。');
    output[key] = lines.filter(Boolean).join('\n\n') + '\n';
  }
  return output;
}
