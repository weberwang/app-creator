import { levelDataSources } from './level-production.mjs';
import { fileIdentityKey, readJson, WorkflowError } from './io.mjs';
import { formalLevelPath } from './level-assembly.mjs';
import { productionIdentity } from './production-scope.mjs';

/** 同一条行为可用于多个场景。编号只在对应场景内唯一，不能用 A 场景的第 1 关抵掉 B 场景的第 1 关。 */
export function addLevelRequirements(expected, definition, batch) {
  const plan = definition.levelPlans.get(batch.batchId);
  expected.levelIds ??= new Set();
  expected.levelScenes ??= new Map();
  for (const id of batch.levelContent.levelIds) expected.levelIds.add(id);
  for (const scene of plan.scenes) {
    const levels = expected.levelScenes.get(scene.sceneId) ?? new Map();
    for (const id of batch.levelContent.levelIds) levels.set(id, { plan, scene });
    expected.levelScenes.set(scene.sceneId, levels);
  }
}

/** 已验收批次的交付文件允许后续演进，当前装配与最终组合必须读回本次实际消费的版本。 */
function sourceIdentity(repo, ref, label, historical) {
  const path = formalLevelPath(repo, ref?.path, label);
  if (typeof ref?.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(ref.sha256)) throw new WorkflowError(label + ' 须提供来源摘要');
  if (!historical) productionIdentity(repo, ref, label);
  return fileIdentityKey(repo, path);
}

/** 生成器按规则组抽样，每个种子都要能在当前算法版本复现，0 也是合法种子。 */
function verifyGenerated(row, label) {
  if (typeof row.generatorVersion !== 'string' || !row.generatorVersion.trim()
    || !Array.isArray(row.samples) || !row.samples.length) throw new WorkflowError(label + ' 缺少生成器版本或种子样本');
  const seen = new Set();
  for (const sample of row.samples) {
    const seed = sample?.seed;
    if ((!Number.isSafeInteger(seed) && !(typeof seed === 'string' && seed.trim())) || seen.has(String(seed))) {
      throw new WorkflowError(label + ' 的生成种子缺失或重复');
    }
    if (typeof sample.outputSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sample.outputSha256) || sample.outputSha256 !== sample.replaySha256) {
      throw new WorkflowError(label + ' 生成内容无法按种子复现 ' + seed);
    }
    seen.add(String(seed));
  }
}

/** 专用工具只在制作批次验一次保存、重开、正式加载的一致性。扩关与阶段 7 不重复验工具。 */
function verifyEditor(repo, editor, scene, historical) {
  const check = scene.editorRoundTrip;
  const entry = sourceIdentity(repo, check?.entryRef, '关卡编辑工具入口', historical);
  if (entry !== fileIdentityKey(repo, editor.entryPath) || entry === fileIdentityKey(repo, scene.sourceRef.path)
    || check.savedSha256 !== scene.sourceRef.sha256 || check.reopenedSha256 !== check.savedSha256) {
    throw new WorkflowError('关卡编辑工具须使用本批入口，保存和重开后与正式加载的关卡源一致');
  }
}

/** 正式四阶段的数据批次从 V2 目录或参数集装配，不允许提交另一份同名测试数据。 */
function dataSources(repo, work, scenes) {
  if (!work.productionGroupsRef) return null;
  const path = productionIdentity(repo, work.productionGroupsRef, '关卡生产分组');
  const { groups, workItemId } = readJson(repo, path, '关卡生产分组');
  if (!Array.isArray(groups) || workItemId !== work.workItemId) throw new WorkflowError('关卡生产分组未绑定本次工作项');
  return levelDataSources(repo, groups, scenes);
}

/** 读取原有用例的机器输出，按场景及正式源合并多关；无需逐关创建工作项、状态图、独立报告或人工决定。 */
export function verifyLevelRuns(repo, work, evidenceRef, expected, caseId, { historical = false } = {}) {
  const report = readJson(repo, evidenceRef.path, '关卡运行输出');
  if (report?.schemaVersion !== '1.0' || report.workItemId !== work.workItemId || report.caseId !== caseId
    || report.status !== 'PASS' || !Array.isArray(report.scenes) || !report.scenes.length) {
    throw new WorkflowError('关卡运行输出须绑定当前工作项、用例和实际场景');
  }
  const done = new Set();
  const verifiedTools = new Set();
  const data = dataSources(repo, work, [...expected.levelScenes.keys()]);
  for (const scene of report.scenes) {
    const levels = expected.levelScenes.get(scene?.sceneId);
    if (!levels || !Array.isArray(scene.levels) || !scene.levels.length) throw new WorkflowError('关卡运行输出缺少有效场景或本场景关卡');
    const path = sourceIdentity(repo, scene.sourceRef, '关卡正式加载源', historical);
    let editorToVerify;
    for (const row of scene.levels) {
      const key = JSON.stringify([scene.sceneId, row?.levelId]);
      const requirement = levels.get(row?.levelId);
      const label = '关卡 ' + scene.sceneId + '/' + row?.levelId;
      if (!requirement || done.has(key)) throw new WorkflowError(label + ' 不在本批范围或重复报告');
      if (row.status !== 'PASS' || typeof row.result !== 'string' || !row.result.trim()) throw new WorkflowError(label + ' 缺少实际通过结果');
      const { plan, scene: host } = requirement;
      if (plan.mode !== 'bespoke' && data && !data.get(path)?.has(scene.sceneId)) throw new WorkflowError(label + ' 未消费 V2 data 组中的正式源');
      if (plan.mode === 'generated' || row.samples !== undefined || row.generatorVersion !== undefined) verifyGenerated(row, label);
      if (work.productionBatchId === plan.batchId && host.deliverTool && scene.editorRoundTrip !== undefined) {
        editorToVerify = host.editor;
      }
      done.add(key);
    }
    // 同一编辑器输出的整组关卡只读取一次工具版本。
    if (editorToVerify) {
      verifyEditor(repo, editorToVerify, scene, historical);
      verifiedTools.add(scene.sceneId);
    }
  }
  for (const [sceneId, levels] of expected.levelScenes) {
    for (const [id, { plan, scene }] of levels) {
      if (!done.has(JSON.stringify([sceneId, id]))) throw new WorkflowError('关卡运行输出遗漏 ' + sceneId + '/' + id);
      if (work.productionBatchId === plan.batchId && scene.deliverTool
        && !verifiedTools.has(sceneId)) throw new WorkflowError('关卡编辑工具缺少一次保存、重开及正式加载验证 ' + sceneId);
    }
  }
}
