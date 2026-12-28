import { readdirSync } from 'node:fs';
import { readJson, repoPath, WorkflowError } from './io.mjs';
import { assertStageReviews } from './engineering-review-gate.mjs';
import { bindingFor, readReferenced, reviewStageRoot, slotKey } from './stage5-review-records.mjs';
import { EVIDENCE_SELECTIONS, KINDS } from './stage5-review-validation.mjs';
import { needsFoundationData } from './foundation-data.mjs';
import { isReviewDecisionIdentity } from './workshop-review-decision.mjs';

/** 只有会先于本阶段执行计划产生的审阅类别才能预先占用证据目录。 */
function planningKinds(work) {
  if (needsFoundationData(work)) return { stage: '4', kinds: EVIDENCE_SELECTIONS };
  if (work.workItemType === 'MODULE') return { stage: 'V1', kinds: new Set(['module-plan']) };
  if (work.visual?.stage === 'V1') return { stage: 'V1', kinds: new Set(KINDS.V1) };
}

/** 冻结计划后还可以补充设计审阅。实施前只核对设计输入，工程验收在产出后另行核对。 */
export function assertPlanningReviews(repo, work) {
  const scope = planningKinds(work);
  if (scope) assertStageReviews(repo, work, scope.stage, scope.kinds);
}

/** 确认公共规范会先于实施计划写入三份只读附件。精调草稿和换版历史按实际归属保留，不参与批准。 */
export function assertPlanningArtFiles(repo, work, name) {
  const root = work.evidenceRoot + '/' + name;
  /** 只接纳控制器写出的固定层级、文件名和同工作项记录，未知文件不能借合法目录混入。 */
  const reject = () => new WorkflowError('拒绝复用身份未确认的美术附件目录：' + root, 'ALREADY_EXISTS');
  const groups = readdirSync(repoPath(repo, root).absolute, { withFileTypes: true });
  if (!groups.length) throw reject();
  for (const group of groups) {
    if (!group.isDirectory() || !/^[a-f0-9-]{36}$/.test(group.name)) throw reject();
    const prefix = root + '/' + group.name + '/';
    const files = readdirSync(repoPath(repo, prefix.slice(0, -1)).absolute, { withFileTypes: true });
    if (!files.length || files.some(file => !file.isFile())) throw reject();
    const names = new Set(files.map(file => file.name));
    if (name === 'visual-standards') {
      if (names.size !== 3 || ['art.md', 'technical.md', 'settings.json'].some(file => !names.has(file))) throw reject();
      const data = readJson(repo, prefix + 'settings.json', '已签美术规范');
      if (data?.workItemId !== work.workItemId || !Array.isArray(data.rows) || !data.rows.length) throw reject();
      continue;
    }
    const drafts = [...names].filter(file => /^[a-f0-9-]{36}\.json$/.test(file));
    if (drafts.length * 3 !== names.size) throw reject();
    for (const file of drafts) {
      const id = file.slice(0, -5);
      const draft = readJson(repo, prefix + file, '精调附件');
      if (!names.has(id + '.source.json') || !names.has(id + '.png') || draft?.id !== id || draft.stage !== '4'
        || draft.reviewVersion !== group.name || draft.workItemId !== work.workItemId || !EVIDENCE_SELECTIONS.has(draft.kind)
        || draft.imageRef?.path !== prefix + id + '.png') throw reject();
      readReferenced(repo, draft.imageRef, '精调附件原图');
      readReferenced(repo, { path: prefix + id + '.source.json', sha256: draft.manifestRef?.sha256 }, '精调来源清单');
    }
  }
}

/** 逐个核对活动槽与历史决定的工作项、目录和批次，历史退回记录不能用来放行。 */
export function assertPlanningReviewFiles(repo, workItemPath, work) {
  const directory = work.evidenceRoot + '/stage5-card-reviews';
  const scope = planningKinds(work);
  /** 所有身份不符、文件夹或遗留执行文件都沿用拒绝复用的错误类型。 */
  const reject = () => new WorkflowError('拒绝复用身份未确认的审阅目录：' + directory, 'ALREADY_EXISTS');
  if (!scope || reviewStageRoot(work, scope.stage) !== work.evidenceRoot) throw reject();
  const entries = readdirSync(repoPath(repo, directory).absolute, { withFileTypes: true });
  const names = new Set(entries.map(({ name }) => name));
  if (!names.size) throw reject();
  for (const entry of entries) {
    const match = /^([a-f0-9]{64})(-[0-9a-f-]{36})?\.json$/.exec(entry.name);
    if (!entry.isFile() || !match || !names.has(match[1] + '.json')) throw reject();
    const value = readJson(repo, directory + '/' + entry.name, '计划前审阅记录');
    if (value?.schemaVersion !== '1.0' || value.slotKey !== match[1] || !/^[0-9a-f-]{36}$/.test(value.generation ?? '')) throw reject();
    const { stage, kind, reviewId } = match[2] ? value : { stage: value.reviewStage, kind: value.reviewKind, reviewId: value.reviewId };
    const binding = bindingFor(repo, workItemPath, work, value.manifestRef, { stage, kind, reviewId });
    if (stage !== scope.stage || !scope.kinds.has(kind) || slotKey(binding) !== match[1]) throw reject();
    if (match[2]) {
      if (value.workItemId !== work.workItemId || !['APPROVED', 'REJECTED'].includes(value.decision)
        || !isReviewDecisionIdentity(value)) throw reject();
    } else if (value.decisionRef) {
      const file = value.decisionRef.path;
      if (!file?.startsWith(directory + '/' + match[1] + '-') || !names.has(file.slice(directory.length + 1))) throw reject();
    }
  }
  // 目录归属检查与正式放行分开，当前清单、决定及附件统一由阶段门复验。
  assertPlanningReviews(repo, work);
}
