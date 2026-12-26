import { WorkflowError } from './io.mjs';
import { designKey } from './product-system-flow.mjs';

/** 只用于比较文本和署名，持久化的编号与展示文字始终保留原文。 */
function normalized(value) {
  return value.normalize('NFKC').toLowerCase().replace(/[\p{P}\p{Z}\p{Cf}\s]/gu, '');
}

/** 预测先于对照，既绑定原始需求也绑定本次封卷，不能沿用退修前的登记。 */
export function checkPrediction(record, prediction, text) {
  if (prediction.sourceId !== record.identity || prediction.spaceHash !== record.frozenHash) {
    throw new WorkflowError('独立推演与阶段 2 来源或本次封卷不一致');
  }
  const author = normalized(text(prediction.reviewer, '独立审查者'));
  if (!author || record.space.perspectives.some(row => normalized(row.author) === author)) {
    throw new WorkflowError('设计作者不能承担本轮独立推演与审查');
  }
  const findings = new Set();
  for (const field of ['mature', 'objects', 'adjacent', 'growth', 'combinations']) {
    const answer = normalized(text(prediction[field], '独立推演 ' + field));
    if (!answer || findings.has(answer) || /^(?:无|通过|已检查|不适用|已完成|同上|无遗漏|ok|pass)$/u.test(answer)) {
      throw new WorkflowError('独立推演须分别说明成熟形态、核心对象、同类配套、成长与组合机会');
    }
    findings.add(answer);
  }
}

/** 验证真正的独立价值。命中典型辅助工作时必须说明用户为何以它为独立目标。 */
function checkValue(item, text) {
  const title = normalized(item.title);
  const mechanical = /^(?:重复|连续|累计)?(?:执行|完成|进行|重试|重复|操作).*(?:[零一二两三四五六七八九十百千万\d]+|指定|多)(?:个)?(?:次|轮|回合)|^(?:验收步骤|测试用例|验证.*(?:生效|有效|成功)|对比两次操作结果|重复执行已有操作|优化界面|增加提示|新手引导|界面优化|更改名称|调整数值)$/u;
  if (mechanical.test(title)) throw new WorkflowError('次数、验收与界面细节应归入规则或验证条件：' + item.title);
  if (!item.benefit || !item.stop) throw new WorkflowError('请标明独立价值 benefit 和分支停止类型 stop：' + item.title);
  if (item.kind === 'scale' && item.benefit !== 'scale') throw new WorkflowError('实际规模扩充请选择 scale 价值类型');
  if (item.benefit === 'information' || /(?:记录操作过程|操作记录|统计|报表|复盘|结果回顾|对比结果|操作日志)/u.test(title)) {
    const purpose = normalized(text(item.purpose, '记录或统计独立成立的用户目标和定位依据 purpose'));
    if (purpose.length < 5 || [title, normalized(item.value), normalized(item.design)].includes(purpose)) {
      throw new WorkflowError('请单独说明记录、统计或复盘与产品定位的关系');
    }
  }
  for (const path of item.paths ?? []) {
    text(path.choice, '分支选择');
    text(path.outcome, '选择成果');
  }
  // 对扩量保留简单路径。非新增系统也必须继续追问配套、衍生方向和规模变化。
  for (const key of ['growth', 'choice', 'output', 'needs', 'subsystems', 'combination', 'potential']) {
    text(item.branch[key], item.title + ' 的分支探索 ' + key);
  }
}

/** 仅对新封卷强制要求流程图语义，已签署原件不补写虚构的策划或审查证据。 */
export function checkPanorama(space, text) {
  text(space.coreTitle, '产品核心短标题', 48);
  const ids = new Set(['product', ...space.systems.map(row => row.id)]);
  if (ids.size !== space.systems.length + 1) throw new WorkflowError('系统编号不能占用 product');
  for (const item of space.items) {
    if (ids.has(item.id)) throw new WorkflowError('方向、系统和产品的审查目标必须唯一');
    ids.add(item.id);
    checkValue(item, text);
  }
  for (const vision of space.visions) {
    if (!vision.stages || new Set(vision.stages.map(normalized)).size !== 4) {
      throw new WorkflowError('每个愿景须分别说明起步、发展、扩张、成熟四个阶段的变化');
    }
    for (const stage of vision.stages) text(stage, '愿景阶段', 48);
  }
  for (const system of space.systems) {
    for (const link of system.links) {
      designKey(link.group, '独立联动组');
      text(link.choice, '联动选择', 48);
      text(link.outcome, '联动结果', 48);
      if (typeof link.feedback !== 'boolean') throw new WorkflowError('联动需明确是否形成反馈');
    }
  }
}

/** 每个新增或变化的方向均须单独写明图中结果与独立构思的差异，不能只给全局分数。 */
export function checkDirectionReviews(record, audit, text) {
  if (record.prediction.reviewer !== audit.reviewer) throw new WorkflowError('对照审查须由先前登记独立推演的审查者完成');
  const pending = new Set(record.reviewIds);
  const evidence = new Set();
  for (const row of audit.directions ?? []) {
    const finding = normalized(text(row.finding, '方向独立对照结论'));
    if (!pending.delete(row.id) || !finding || evidence.has(finding) || /^(?:通过|无遗漏|合格|已检查|不适用|pass)$/u.test(finding)) {
      throw new WorkflowError('请对本轮受影响的方向各自提交一次具体审查结论');
    }
    evidence.add(finding);
  }
  if (pending.size || !audit.directions) throw new WorkflowError('独立审查尚未覆盖本轮全部方向');
}

/** 旧审查只可覆盖内容和来源均未改变的方向，历史中必须保有其真实对照记录。 */
export function verifyCoverage(record, digest) {
  const pending = new Set(record.reviewIds);
  const reviewed = new Map();
  for (const entry of record.history ?? []) {
    if (entry.audit?.verdict !== 'pass' || entry.prediction?.sourceId !== record.identity) continue;
    reviewed.set(entry.audit.spaceHash, new Set(entry.audit.directions?.map(row => row.id)));
  }
  const retained = new Map((record.retained ?? []).map(row => [row.id, row]));
  for (const item of record.space.items) {
    if (pending.delete(item.id)) continue;
    const row = retained.get(item.id);
    if (!row || row.digest !== digest(item) || !reviewed.get(row.spaceHash)?.has(item.id)) {
      throw new WorkflowError('尚未取得有效的分支审查依据：' + item.title);
    }
  }
  if (pending.size) throw new WorkflowError('审查范围含未知方向');
}
