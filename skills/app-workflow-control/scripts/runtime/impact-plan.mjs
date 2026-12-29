import { STAGES, STAGE_LABELS } from './constants.mjs';
import { fileIdentityKey } from './io.mjs';
import { changeInstruction } from './module-change-policy.mjs';

/** 动作描述待办，不签发决定、工程修改权限或验收凭据。 */
const labels = { keep: '无需处理', sync: '自动同步', verify: '仅需复验', modify: '局部修改', review: '重新审阅', pending: '暂待判断' };

/** 计划只投影可读内容，文件身份、原始路径和判定依据留在绑定的归档里。 */
function plain(text) {
  return String(text ?? '').replace(/(?:[a-z]:[\\/]|(?:[.\w-]+[\\/])+)[^\s，。；、]*/giu, '相关文件')
    .replace(/\s+/gu, ' ').trim().slice(0, 160);
}

/** 同一对象可能保留批准、等待输入复核并重验交付，四类状态不能互相覆盖。 */
function step(aspect, target, action, reason) {
  const key = Object.hasOwn(labels, action) ? action : 'pending';
  return { aspect, target: plain(target), action: key, label: labels[key], reason: plain(reason) || '尚需核实影响依据' };
}

/** 统一生成卡片与命令结果。计数表示处理事项，同一对象可有多项动作。 */
export function impactPlan(rows, next) {
  const unique = [...new Map(rows.map(row => [JSON.stringify(row), row])).values()];
  const summary = Object.entries(labels).map(([key, label]) => {
    const count = unique.filter(row => row.action === key).length;
    return count && label + ' ' + count + ' 项';
  }).filter(Boolean).join('，');
  return { summary, rows: unique, next };
}

/** 使用正式分流结果和逐项依据，不根据主题词或阶段顺序猜测下游。 */
export function changeImpactPlan(repo, work, preview, spec) {
  const { route, groups, directGroupIds, relatedWorkItems } = preview;
  const rows = [];
  if (preview.documentsOnly) rows.push(step('dependency', '当前规则文档', 'sync', '按固定路径读取最新正文，原地修改并同步实际使用方。保留原审阅与绑定。'));
  const decisions = new Map();
  for (const decision of spec.assessment?.decisions ?? []) {
    for (const id of decision.groupIds) decisions.set(id, decision);
  }
  const peers = new Map((spec.assessment?.relatedWorkItems ?? []).map(row => [fileIdentityKey(repo, row.workItemPath), row]));
  for (const group of groups) {
    const decision = decisions.get(group.id);
    const direct = directGroupIds.includes(group.id);
    rows.push(step('execution', group.name || group.id, direct ? 'modify' : decision?.action,
      direct ? spec.reason || '本次指定的修改对象' : decision?.reason || '已发现关联，需核对是否使用变化的内容'));
  }
  for (const module of preview.modules ?? []) {
    const direct = module.relation === 'direct';
    rows.push(step('execution', '工程模块 · ' + module.moduleId, direct && !preview.documentsOnly ? 'modify' : 'verify',
      preview.documentsOnly ? '核对实际使用的条款，受影响时同步实现和测试，无关时保留' :
      direct ? '命中本轮修改路径' : '核对实际接口、交付和验证结果，不自动扩大修改授权'));
  }
  for (const peer of relatedWorkItems) {
    const decision = peers.get(fileIdentityKey(repo, peer.workItemPath));
    if (peer.relations?.includes('frozen-document')) {
      rows.push(step('dependency', '工作项 · ' + peer.workItemId, 'pending', '该文件还用作冻结依据。保留原件，核对实际需要同步的工作文档。'));
      continue;
    }
    rows.push(step('dependency', '工作项 · ' + peer.workItemId, decision?.action ?? (preview.documentsOnly ? 'verify' : undefined),
      decision?.reason || '需核对实际消费关系和交付依据'));
  }
  if (work.stageId === 'scene-production' && route && !route.upstream.length
    && route.rows.some(row => !['design', 'groups', 'fix'].includes(row.kind))) {
    rows.push(step('dependency', 'V0 生产分析', 'sync', route.newModule
      ? '新模块单独分析，沿用项目讨论' : '同步变化、使用方与复验范围，保留已有讨论，无需重新确认'));
  }
  for (const row of route?.rows ?? []) {
    const target = row.upstream ? '阶段 ' + row.upstream + ' · ' + row.object : row.phase + ' · ' + row.object;
    if (row.kind === 'withdraw') rows.push(step('dependency', target, 'sync', '撤回待处理差异，保留此前生效的版本'));
    else if (row.upstream) rows.push(step('review', target, 'review', row.reason));
    else if (row.resolution || row.phase === 'V1') rows.push(step('dependency', target, 'sync', row.reason));
    else rows.push(step('execution', target, 'modify', row.reason));
  }
  if (route?.newModule) rows.push(step('execution', '原工作项 · ' + work.workItemId, 'keep', '新增独立模块，保留来源进度和验收'));
  const phase = route?.phase ?? ({ production: 'V2', implementation: 'V3' })[preview.scope ?? spec.scope];
  if (work.stageId === 'scene-production' && !route?.upstream.length && phase) {
    if (phase > 'V1') rows.push(step('review', 'V1 模块方案', 'keep', '未改变已确认的方案决定'));
    if (work.visual && phase === 'V3') rows.push(step('review', 'V2 设计稿', 'keep', '仅限按已确认稿实现，改变显示物体须先回 V2 出稿'));
    if (phase === 'V2' && preview.repairCause && preview.repairCause !== 'design') {
      rows.push(step('review', 'V2 设计稿', 'keep', '核对原稿与原批准，从 ' + preview.nextStep + ' 修正偏差并重验下游'));
    } else if (phase === 'V2' && preview.displayRequired) rows.push(step('review', 'V2 显示设计', 'review', '新增或修改显示物体须先出稿并确认，沿用未变的独立设计'));
    rows.push(step('acceptance', 'V4 交付验收', 'verify', '实际交付须复验，人工验收和外部操作仍需授权'));
  }
  if (!rows.length) rows.push(step('dependency', STAGE_LABELS[work.stageId], 'pending', '仅凭路径无法确定改变了哪些决定，需核对改前与改后内容'));
  const next = preview.documentsOnly ? '先读原路径最新正文，写入前列全直接和间接受影响的路径与字段，补查未登记的使用方。原地同步相关文件后回查。仅文档变化无需登记新轮次、重审或重绑，行为变化按受影响范围复验。'
    : rows.some(row => row.action === 'pending') ? '先核对待判断项，可补充遗漏的关联组或工作项后重新评估。'
    : route ? changeInstruction(route) : '按评估范围处理，保留既有审批和验收要求。';
  return impactPlan(rows, next);
}

/** 单卡重置以实际写入集为准。仅存在项目归属关系时，等待项目恢复后再核实生产依据。 */
export function reviewResetImpact(items, selected, retained) {
  const rows = [];
  for (const item of items) {
    const name = item.work.workItemId;
    // 项目章节共用活动表，按原批准代次识别候选，避免把等待复核显示成需要再次确认。
    const candidates = new Set();
    for (const { value } of item.writes) {
      const slots = item.work.workItemType === 'PROJECT' ? [value, ...Object.values(value)] : [value];
      for (const slot of slots) if (slot?.inheritanceCandidate?.generation) candidates.add(slot.inheritanceCandidate.generation);
    }
    const retainedStages = item.next !== item.work ? item.next.transitionHistory?.at(-1)?.retainedReviewStages : undefined;
    for (const card of item.rows) {
      const target = name + ' · ' + card.title;
      const affected = item.affected.includes(card);
      const inherit = affected && candidates.has(card.reviewVersion);
      if (!affected && retainedStages?.includes(card.phaseId)) rows.push(step('dependency', target, 'verify', '保留批准，进入该阶段时自动核对原稿和输入'));
      else if (!affected) rows.push(step('review', target, 'keep', '本次不撤销该审阅记录'));
      else if (inherit) rows.push(step('dependency', target, 'pending', '等待上游确认，材料与决定等价且验签通过时自动沿用'));
      else rows.push(step('review', target, 'review', card === selected ? '本次选中的审阅' : '直接或间接使用了被撤销的依据'));
    }
    if (item.next !== item.work && item.work.workItemType !== 'PROJECT' && item.stages?.length) {
      rows.push(step('execution', name, 'modify', '只恢复受影响的执行环节，保留未失效的材料'));
      if (item.work.moduleAcceptanceRef || item.work.integrationEvidenceRef || item.work.finalIntegrationRef) {
        rows.push(step('acceptance', name, 'verify', '重新核对交付与验收证据，原结果仅供追溯'));
      }
    }
  }
  for (const peer of retained) {
    rows.push(step('execution', peer.workItemId, 'keep', peer.reason));
    rows.push(step('dependency', peer.workItemId, 'verify', '项目确认后核对实际使用的基线，一致时继续，变化时仅处理冲突项'));
  }
  return impactPlan(rows, '先处理所选审阅，再复核关联输入。原决定仍适用时自动沿用，依据有变化时只重审受影响项。');
}

/** 整阶段重置使用用户明确指定的范围，不套用单卡的局部重置语义。 */
export function stageResetImpact(plan, files) {
  const rows = plan.affectedStages.map(id => step('execution', STAGE_LABELS[id] ?? id, 'modify', '已选择整阶段重置，该阶段在实际回退范围内'));
  const deleted = files.filter(file => file.action === 'delete').length;
  if (deleted) rows.push(step('execution', deleted + ' 个文件', 'modify', '仅处理已勾选且通过归属复核的文件，保留恢复副本'));
  if (files.length > deleted) rows.push(step('execution', '其余列出的文件', 'keep', '本次不删除，保留文件不等于沿用原验收'));
  return impactPlan(rows, '从所选阶段重新推进。只需修改一个决定时，可改用单卡重置。');
}

/** 主动删除与建议删除都只归档已核实无阻塞引用的工作项。 */
export function deletionImpact(item) {
  return impactPlan([step('execution', item.title, 'modify', '从活动工作项移至存档，保留原编号'),
    step('execution', '工程文件和证据', 'keep', '归档不删除文件，也不重置其他工作项')], '确认归档范围后继续处理其余工作项。');
}

/** 项目卡与原决定分开描述，重审提示不会被解释为下游已经获得授权。 */
export function projectReviewImpact(stage, slot, record, work) {
  const reset = work.transitionHistory?.findLast(entry => entry.resetProductStages);
  if (!slot?.reviewReset && !slot?.inheritanceCandidate && !record?.inheritedFrom && !work.returnRecord
      && !reset?.resetProductStages.includes(STAGES[stage - 1])) return;
  const rows = [step('review', STAGE_LABELS[STAGES[stage - 1]], record?.inheritedFrom ? 'sync' : record ? 'keep' : 'review',
    record?.inheritedFrom ? '原材料与确认内容已核对一致' : record ? '保留本轮已记录的决定' : '仅处理当前稿件的决定')];
  for (const id of reset?.retainedReviewStages ?? []) {
    if (STAGES.indexOf(id) < stage) continue;
    rows.push(step('dependency', STAGE_LABELS[id] ?? id, 'verify', '保留原决定，使用前核对材料及实际依赖'));
  }
  return impactPlan(rows, record ? '按当前决定继续，沿用仍有效的材料。' : '核对本次变化并作出决定，无需逐阶段重复确认。');
}
