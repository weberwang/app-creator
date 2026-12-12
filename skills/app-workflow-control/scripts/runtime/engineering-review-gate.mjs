import { existsSync, lstatSync, readdirSync } from 'node:fs';
import { readJson, repoPath, WorkflowError } from './io.mjs';
import { bindingFor, currentDecision, currentSlot, readReferenced, slotKey } from './stage5-review-records.mjs';
import { getWorkSource } from './work-source.mjs';

/** 仅核验当前批次明确交给用户的工程或集成事项，普通技术检查仍由原有证据门完成。 */
export function assertEngineeringReviews(repo, work) {
  const foundation = work.workItemType === 'FOUNDATION';
  if (!foundation && !(work.workItemType === 'INTEGRATION' && work.integrationPurpose === 'feature')) return;
  const workItemPath = getWorkSource(work);
  if (!workItemPath || !work.evidenceRoot) return;
  const directory = repoPath(repo, `${work.evidenceRoot}/stage5-card-reviews`, '工程审阅目录');
  if (!existsSync(directory.absolute)) return;
  if (!lstatSync(directory.absolute).isDirectory()) throw new WorkflowError('工程审阅目录无效');
  const kind = foundation ? 'foundation-review' : 'cross-module-review';
  // 每个稳定审阅标识仅有一个当前槽。历史决定带随机后缀，绝不能据此阻断重送后的新版本。
  for (const name of readdirSync(directory.absolute)) {
    if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
    const slot = readJson(repo, `${directory.relative}/${name}`, '工程审阅槽');
    if (slot.reviewKind !== kind) continue;
    const stage = foundation ? '4' : '6';
    const binding = bindingFor(repo, workItemPath, work, slot.manifestRef, { kind, stage, reviewId: slot.reviewId });
    if (slotKey(binding) + '.json' !== name) continue;
    // 在读取清单前识别本轮范围，防止退回后改写或删除清单即被当作从未送审。
    const manifest = JSON.parse(readReferenced(repo, slot.manifestRef, '工程审阅清单', 1024 * 1024).bytes);
    if (manifest?.kind !== kind || manifest.workItemId !== work.workItemId || manifest.stage !== stage
      || manifest.reviewId !== slot.reviewId) throw new WorkflowError('工程审阅清单与本轮送审范围不一致');
    const decision = currentDecision(binding, currentSlot(binding));
    if (decision?.decision !== 'APPROVED') {
      const reason = decision?.decision === 'REJECTED' ? '已退回，请修改后重新送审' : '待用户确认';
      throw new WorkflowError(`「${manifest.title}」${reason}`, 'ENGINEERING_REVIEW_REQUIRED');
    }
    // 工程检查通过不能代替用户对具体交付版本的决定，已确认的附件也必须保持一致。
    for (const item of manifest.items) {
      if (item.image) readReferenced(repo, item.image, '工程审阅图片');
      for (const part of [item, ...(item.children ?? [])]) {
        for (const ref of part.artifacts ?? []) readReferenced(repo, ref, '工程审阅附件');
      }
    }
  }
}
