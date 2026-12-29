import { existsSync, readdirSync } from 'node:fs';
import { readJson, repoPath, WorkflowError } from './io.mjs';
import { getWorkSource } from './work-source.mjs';
import { bindingFor, currentDecision, currentSlot, readReferenced, reviewStageRoot, slotKey } from './stage5-review-records.mjs';
import { normalizeV3Review, bindV3LayoutElements } from './v3-review-model.mjs';
import { assertV3Scope } from './v3-scene-routing.mjs';
import { resolveDecompositionImage } from './v3-review-image.mjs';

/** 只索引本轮专用卡的活动决定，拒绝历史决定、被替换的清单或不同工作项的同名卡。 */
function approvedCards(repo, work) {
  const cards = new Map();
  const directory = repoPath(repo, reviewStageRoot(work, 'V2') + '/stage5-card-reviews', 'V2 审阅目录');
  if (!existsSync(directory.absolute)) return cards;
  for (const name of readdirSync(directory.absolute)) {
    if (!/^[A-Za-z0-9_-]+\.json$/u.test(name) || /-[a-f0-9-]{36}\.json$/u.test(name)) continue;
    const slot = readJson(repo, directory.relative + '/' + name, 'V2 审阅槽');
    if (!['decomposition', 'layout', 'native-handoff'].includes(slot.reviewKind) || !slot.decisionRef) continue;
    // 从活动清单读取当轮展示的修订图，不能只用阶段与批次反推展示对象。
    const manifest = JSON.parse(readReferenced(repo, slot.manifestRef, 'V2 审阅清单', 1024 * 1024).bytes);
    const binding = bindingFor(repo, getWorkSource(work), work, slot.manifestRef, manifest);
    if (slotKey(binding) + '.json' !== name) continue;
    binding.decompositionDecisionRef = slot.decompositionDecisionRef;
    const decision = currentDecision(binding, currentSlot(binding));
    if (decision?.decision === 'APPROVED') cards.set(decision.userMessageRef, slot);
  }
  return cards;
}

/** 按人工确认的消息身份回读原卡，重新验证样本，防止确认后改配置再直接推进。 */
function readCard(repo, work, cards, review, kind) {
  const slot = cards.get(review.userMessageRef);
  if (!slot || slot.reviewKind !== kind) throw new WorkflowError('二维场景 V2 确认须关联本轮已通过的专用审阅卡：' + kind);
  const raw = JSON.parse(readReferenced(repo, slot.manifestRef, 'V2 专用卡清单', 1024 * 1024).bytes);
  const manifest = resolveDecompositionImage(repo, raw);
  if (kind === 'decomposition' && slot.displayedImagePath !== manifest.v3?.revisionImage?.path) {
    throw new WorkflowError('拆解确认与本轮展示的修订图不匹配');
  }
  if (manifest.reviewId !== slot.reviewId || manifest.workItemId !== work.workItemId
    || manifest.stage !== 'V2' || manifest.kind !== kind) throw new WorkflowError('V2 专用卡身份不匹配');
  const model = kind === 'native-handoff' ? undefined : normalizeV3Review(kind, manifest.v3, work.stack);
  if (kind !== 'layout') assertV3Scope(repo, work, manifest, model);
  return { slot, manifest, model };
}

/** 已验证的复用链不再送审。无界面的场景以一次整体交接覆盖本目标的素材和空间依据。 */
export function assertWorldReviewCards(repo, work) {
  let cards;
  for (const target of work.visual.targets) {
    const review = readJson(repo, target.reviews.LAYOUTDecomposition.path, '拆解确认');
    if (review.workItemId !== work.workItemId) continue;
    cards ??= approvedCards(repo, work);
    const native = cards.get(review.userMessageRef)?.reviewKind === 'native-handoff';
    const source = readCard(repo, work, cards, review, native ? 'native-handoff' : 'decomposition');
    const image = source.manifest.items.find((item) => item.id === 'approved-v2-source')?.image;
    if (image?.path !== target.referenceTarget.path) throw new WorkflowError('拆解专用卡须使用本目标已确认的原图');
    const layoutReview = readJson(repo, target.reviews.LAYOUTLayout.path, '布局确认');
    if (native) {
      if (layoutReview.userMessageRef !== review.userMessageRef) throw new WorkflowError('纯场景的素材与空间依据须来自同一交接决定');
      continue;
    }
    const layout = readCard(repo, work, cards, layoutReview, 'layout');
    if (layout.slot.reviewId !== source.slot.reviewId || layout.slot.decompositionDecisionRef?.path !== source.slot.decisionRef.path
      || layout.model.decompositionReview.path !== source.slot.manifestRef.path) {
      throw new WorkflowError('布局专用卡未绑定当前拆解决定');
    }
    bindV3LayoutElements(layout.model.nodes, source.model.elements);
  }
}
