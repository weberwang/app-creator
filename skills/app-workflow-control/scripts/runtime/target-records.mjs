import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { statSync } from 'node:fs';
import { dirname } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import * as zlib from 'node:zlib';
import { crc32 as portableCrc32 } from '../../../app-asset-workflow/scripts/png-raster.mjs';
import { atomicWriteJson, readJson, repoPath, WorkflowError } from './io.mjs';
import { isDesignProposal } from './figma-app-contract.mjs';
import { inspectGenerationFile } from './generation-files.mjs';
import { productionIdentity } from './production-scope.mjs';
import { digest, readReferenced, imageType } from './stage5-review-records.mjs';

/** 简报和交稿是 V2.1 的两次机器调用，任务编号用于证明设计稿承接本轮输入。 */
export const TARGET_STEPS = Object.freeze(['brief', 'master', 'layout', 'assets', 'preview', 'freeze']);
/** 不给独立设计提案、三维世界和无显示模块增加平面制图任务。 */
export function needsVisualTarget(work) {
  return Boolean(work.visual && work.workItemType !== 'FOUNDATION' && !isDesignProposal(work)
    && work.visual.designRoute !== 'world-3d');
}

/** 历史豁免仅用于仍持有真实终审的旧工作项。新生产包缺件必须按原合同修复。 */
export function acceptedWithoutTarget(work, data) {
  return !work.visual?.targetProgressRef && data?.visualTarget === undefined && Boolean(work.moduleAcceptanceRef)
    && work.visual?.stage === 'V4' && ['PASSED', 'INTEGRATING', 'RELEASING', 'COMPLETE'].includes(work.globalState);
}

/** 读取前验证完整引用，禁止依据扩展名或路径字符串推定角色。 */
export function readTargetJson(repo, ref, label) {
  return readJson(repo, productionIdentity(repo, ref, label), label);
}

/** 防止同名文件、不同轮次和数据类型间发生隐式转换。 */
export function requireEqual(left, right, label) {
  if (!isDeepStrictEqual(left, right)) throw new WorkflowError(label + ' 与本轮冻结依据不一致');
}

/** 登记新产物时拒绝早于本轮任务的旧文件。冻结后仅凭摘要复核，不受检出或迁移后的时间戳影响。 */
export function assertProducedAfter(repo, request, product, label) {
  const issued = statSync(repoPath(repo, request.path).absolute, { bigint: true });
  const output = statSync(repoPath(repo, product.path).absolute, { bigint: true });
  if (output.mtimeNs < issued.mtimeNs) throw new WorkflowError(label + ' 早于本轮任务，请重新制作或按真实来源登记复用');
}

/** 验证单帧 PNG 的区块边界和校验码。只处理文件结构，不对截图解码、评分或推断画面内容。 */
export function validPngStructure(bytes) {
  if (imageType(bytes) !== 'image/png' || bytes.length < 57 || bytes.readUInt32BE(8) !== 13
      || bytes.toString('ascii', 12, 16) !== 'IHDR') return false;
  const crc = zlib.crc32 ?? portableCrc32;
  let dataLength = 0;
  for (let start = 8; start + 12 <= bytes.length;) {
    const length = bytes.readUInt32BE(start);
    const end = start + 8 + length;
    if (end + 4 > bytes.length || crc(bytes.subarray(start + 4, end)) !== bytes.readUInt32BE(end)) return false;
    const type = bytes.toString('ascii', start + 4, start + 8);
    if (type === 'acTL' || (type === 'IHDR' && start !== 8)) return false;
    if (type === 'IDAT') dataLength += length;
    if (type === 'IEND') return dataLength > 0 && length === 0 && end + 4 === bytes.length;
    start = end + 4;
  }
  return false;
}

/** 所有大图按卡片可读范围限制，仅读取文件身份和几何，不作像素相似度判断。 */
export function targetPng(repo, ref, label, viewport) {
  const { bytes } = readReferenced(repo, ref, label, 16 * 1024 * 1024);
  if (!validPngStructure(bytes)) {
    throw new WorkflowError(label + ' 须为完整 PNG 图片，不能用流程图文件、文字或错误格式替代');
  }
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  if (!width || !height || width * height > 40_000_000
      || (viewport && (width !== viewport.width || height !== viewport.height))) {
    throw new WorkflowError(label + ' 与目标视口尺寸不一致或像素数超限');
  }
  return bytes;
}

/** 每一步写入独立目录。中断或重试时，旧收据指向的资产、预览和分组不会被覆盖。 */
export function targetDirectory(work) {
  // 单卡重审只撤销批准，保留原交稿和简报的证据目录；整阶段回退会清除该映射。
  return work.reviewStageRoots?.V2 ?? (work.visual.stage === 'V2' ? work.evidenceRoot : undefined);
}

/** 以工作项、V1 和全局方案锁定链的归属，避免用另一页或返工前的生产结果顶替。 */
export function targetBinding(work) {
  return {
    projectId: work.projectId, stack: work.stack, workItemId: work.workItemId, objectId: work.visual.objectId,
    // 游戏独立弹窗没有设计路线。与 JSON 落盘结果保持一致，已声明的路线仍须严格匹配。
    ...(work.visual.designRoute !== undefined && { designRoute: work.visual.designRoute }),
    root: targetDirectory(work), functionBaselineRef: work.visual.functionBaselineRef,
    ...(work.moduleIncrementRef ? { moduleIncrementRef: work.moduleIncrementRef } : { modulePlanDecisionRef: work.modulePlanDecisionRef }),
    globalVisualBaselineRef: work.globalVisualBaselineRef,
    imageRoutesRef: work.imageRoutesRef ?? null,
  };
}

/** 写入控制器生成的规范文件并对实际落盘字节建档。 */
export async function saveTargetJson(repo, path, data) {
  await atomicWriteJson(repo, path, data);
  return inspectGenerationFile(repo, path, { maxBytes: 16 * 1024 * 1024 });
}

/** 只允许创建本次控制器指定的文件，避免覆盖正式美术和用户原稿。 */
export async function saveTargetBytes(repo, path, bytes) {
  const file = repoPath(repo, path, '视觉生产输出');
  await mkdir(dirname(file.absolute), { recursive: true });
  await writeFile(repoPath(repo, path).absolute, bytes, { flag: 'wx' });
  return { path: file.relative, sha256: digest(bytes) };
}

/** 保存 PNG 时使用与关卡输入相同的一次性创建策略。 */
export const saveTargetPng = saveTargetBytes;

/** 以不可预测的短编号分隔同一工作项内被打断、重试及分支修订的步骤。 */
export function newStepDirectory(work) {
  const root = work.visual?.stage === 'V2' ? targetDirectory(work) : work.evidenceRoot;
  return root + '/target/' + (work.revision + 1) + '-' + randomUUID().slice(0, 8);
}

/** 逆向读回上一个有效节点。重做上游步骤只复用它之前的产物，后续必须按顺序重新冻结。 */
export function readTargetSteps(repo, work, before) {
  const limit = before ? TARGET_STEPS.indexOf(before) : TARGET_STEPS.length;
  const steps = {};
  let ref = work.visual.targetProgressRef;
  if (!limit) return steps;
  let index;
  while (ref) {
    const entry = readTargetJson(repo, ref, 'V2 视觉生产步骤');
    const position = TARGET_STEPS.indexOf(entry?.step);
    if (position < 0 || (index !== undefined && position !== index - 1)
        || entry?.kind !== 'visual-production-step' || entry.schemaVersion !== '1.0'
        || !Number.isSafeInteger(entry.revision) || entry.revision < 1 || entry.revision > work.revision
        || !ref.path.startsWith(targetDirectory(work) + '/target/' + entry.revision + '-')
        || (index !== undefined && entry.revision >= steps[TARGET_STEPS[index]].revision)) {
      throw new WorkflowError('V2 视觉生产收据的顺序、轮次或目录错误');
    }
    requireEqual(entry.binding, targetBinding(work), 'V2 视觉生产步骤');
    steps[entry.step] = { ...entry, ref };
    ref = entry.previousRef;
    index = position;
  }
  if ((index !== undefined && index !== 0) || (before && !steps[TARGET_STEPS[limit - 1]])) {
    throw new WorkflowError('缺少先决步骤，请依次执行 visual-target --step ' + TARGET_STEPS.slice(0, limit).join(' → '));
  }
  for (const step of TARGET_STEPS.slice(limit)) delete steps[step];
  return steps;
}

/** 使用上一个收据的实际摘要串联五个阶段，禁止把下游文件回填到旧轮次。 */
export async function recordTargetStep(repo, work, directory, step, previousRef, result) {
  const receipt = {
    kind: 'visual-production-step', schemaVersion: '1.0', step, binding: targetBinding(work),
    revision: work.revision + 1, previousRef: previousRef ?? null, result,
  };
  return saveTargetJson(repo, directory + '/step.json', receipt);
}
