import { recordKey } from './reference-keys.mjs';
import { lstatSync } from 'node:fs';
import { atomicWriteJson, fileIdentityKey, readJson, repoPath, WorkflowError } from './io.mjs';
import { withWorkLock } from './work-lock.mjs';
import { loadWork } from './workflow.mjs';
import { inspectGenerationFile } from './generation-files.mjs';
import { preflightCgShotList } from './cg-shot-list.mjs';

const ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;

/** 限定回执只接收标识，避免将凭据和地址写入项目。 */
function identifier(value, label) {
  if (typeof value !== 'string' || !ID.test(value) || /^(?:sk-|api[_-]?key|bearer|token|secret)/i.test(value)) {
    throw new WorkflowError(`${label}必须是非秘密的短标识`);
  }
  return value;
}

/** 核对真实工作项与冻结输入文件，并形成稳定候选身份。 */
function identity(repo, args) {
  const path = repoPath(repo, args.workItemPath, '工作项路径').relative;
  const work = loadWork(repo, path);
  if (work.stageId !== 'scene-production' || !work.visual) throw new WorkflowError('回执仅适用于场景生产工作项');
  const assetId = identifier(args.assetId, 'assetId');
  const candidateId = identifier(args.candidateId, 'candidateId');
  const provider = identifier(args.provider, 'provider');
  const configVersion = identifier(args.configVersion, 'configVersion');
  if (args.inputKind !== undefined && args.inputKind !== 'cg-shot-list') throw new WorkflowError('生成输入类型无效');
  // Windows 的同一文件可由不同大小写路径指向，回执身份必须沿用控制器的文件身份规则。
  const inputPath = fileIdentityKey(repo, args.inputPath);
  const workItemPath = fileIdentityKey(repo, path);
  return { path, work, base: { workItemPath, workItemId: work.workItemId, projectId: work.projectId,
    visualCandidateId: work.visual.candidateId ?? null, assetId, candidateId, provider, configVersion,
    inputPath, ...(args.inputKind === undefined ? {} : { inputKind: args.inputKind }) } };
}

/** 仅以候选稳定身份定位回执，输入或供应商变更会触发冲突。 */
function receiptPath(base) {
  const owner = recordKey(base.projectId, base.workItemId);
  return `.workflow-control/generation-receipts/${owner}/${recordKey(base.assetId)}/${recordKey(base.candidateId)}.json`;
}

/** 投影后续动作，完成状态始终重新核对真实本地产物。 */
function project(repo, record) {
  if (record.status === 'artifact') {
    inspectGenerationFile(repo, record.artifact.path);
    return { next: 'completed', receipt: record };
  }
  return { next: ({ intent: 'unknown', task: 'query', result: 'fetch' })[record.status], receipt: record };
}

/** 使用工作项锁串行推进付费任务回执，不执行供应商调用。 */
export async function generationReceipt(repo, args, signal) {
  const initial = identity(repo, args);
  return withWorkLock(repo, initial.path, async () => {
    signal?.throwIfAborted();
    const { base, work } = identity(repo, args);
    const path = receiptPath(base);
    const absolute = repoPath(repo, path, '回执路径').absolute;
    const stat = lstatSync(absolute, { throwIfNoEntry: false });
    if (stat && (!stat.isFile() || stat.isSymbolicLink() || stat.size > 16384)) throw new WorkflowError('回执文件无效');
    let record = stat ? readJson(repo, path, '生成回执') : undefined;
    if (record && (record.schemaVersion !== '1.0' || JSON.stringify(record.identity) !== JSON.stringify(base)
      || !['intent', 'task', 'result', 'artifact'].includes(record.status))) {
      throw new WorkflowError('生成依据、供应商配置或回执内容已变化，不能沿用当前候选');
    }
    if (!['inspect', 'start', 'task', 'result', 'artifact'].includes(args.action)) throw new WorkflowError('回执操作无效');
    if (!record && args.action === 'inspect') return { next: 'missing' };
    if (!record) {
      if (args.action !== 'start') throw new WorkflowError('请先登记生成意图');
      if (work.visual.stage !== 'V4' || work.globalState !== 'IMPLEMENTING') {
        throw new WorkflowError('当前工作项必须处于 V4 实施中才能开始生成');
      }
      // 仅在分配首次提交资格前读取 CG 的参考素材，已提交任务恢复时以冻结的镜头单身份为准。
      if (base.inputKind === 'cg-shot-list') {
        preflightCgShotList(repo, base.inputPath);
      } else {
        inspectGenerationFile(repo, base.inputPath);
      }
      record = { schemaVersion: '1.0', identity: base, status: 'intent' };
      await atomicWriteJson(repo, path, record);
      return { next: 'submit', receipt: record };
    }
    inspectGenerationFile(repo, base.inputPath);
    if (args.action === 'inspect' || args.action === 'start') return project(repo, record);
    if (args.action === 'task') {
      const taskId = identifier(args.taskId, 'taskId');
      if (record.status !== 'intent' && !(record.status === 'task' && record.taskId === taskId)) throw new WorkflowError('任务回执与已有状态冲突');
      record.status = 'task';
      record.taskId = taskId;
    } else if (args.action === 'result') {
      const resultId = identifier(args.resultId, 'resultId');
      if (!['intent', 'task', 'result'].includes(record.status) || (record.status === 'result' && record.resultId !== resultId)) {
        throw new WorkflowError('供应商结果与已有状态冲突');
      }
      record.status = 'result';
      record.resultId = resultId;
    } else {
      if (!['result', 'artifact'].includes(record.status)) throw new WorkflowError('请先登记供应商结果');
      const artifactPath = repoPath(repo, args.artifactPath, '生成产物').relative;
      inspectGenerationFile(repo, artifactPath);
      if (record.status === 'artifact' && record.artifact.path !== artifactPath) {
        throw new WorkflowError('产物与已登记结果冲突');
      }
      record.status = 'artifact';
      record.artifact = { path: artifactPath };
    }
    signal?.throwIfAborted();
    await atomicWriteJson(repo, path, record);
    return project(repo, record);
  });
}
