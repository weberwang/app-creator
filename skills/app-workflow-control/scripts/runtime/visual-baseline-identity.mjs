import { lstatSync, readFileSync, statSync } from 'node:fs';
import { fileIdentityKey, readJson, repoPath, requireFile, WorkflowError } from './io.mjs';
import { selectedFigmaCandidate } from './figma-app-contract.mjs';
import { world3dFile } from './world3d-contract.mjs';

/** 验证项目内基线文件路径和非空内容。 */
function verifyIdentity(repo, identity, label) {
  if (!identity?.path) throw new WorkflowError(`${label} 必须绑定路径`);
  const path = requireFile(repo, identity.path, label);
  if (!statSync(repoPath(repo, path, label).absolute).size) throw new WorkflowError(`${label} 为空`);
  return path;
}

/** 同一轮审阅或生图请求只登记一次各张全局稿，下一轮重新核对文件。 */
export function createGlobalDraftCheck(repo, work) {
  const paths = new Set();
  const images = new Map();
  let loaded = false;

  /** 方向规格可以继续作为三维设计依据，常驻 HUD 则有自己的图片基线。 */
  function collect(ref) {
    const path = verifyIdentity(repo, ref, '全局视觉基线');
    const baseline = readJson(repo, path, '全局视觉基线');
    if (baseline.designRoute === 'world-3d') return;
    // 未选中的风格草图也不能直接交付。组合方向和直接 Figma 的节点稿一并排除。
    for (const draft of [...(baseline.candidates ?? []), baseline.combination].filter(Boolean)) {
      const file = requireFile(repo, draft.path, '阶段 4 全局候选稿');
      paths.add(fileIdentityKey(repo, file));
      const size = statSync(repoPath(repo, file).absolute).size;
      if (!images.has(size)) images.set(size, []);
      images.get(size).push(file);
      if (draft.figmaSnapshotRef) {
        paths.add(fileIdentityKey(repo, draft.figmaSnapshotRef.path));
      }
    }
  }

  /** 对照当前项目的候选文件路径，避免全局参考稿被直接用作正式稿。 */
  return function matchesGlobalDraft(refs) {
    if (!refs.some((ref) => ref?.path)) return false;
    if (!loaded) {
      for (const ref of [work.globalVisualBaselineRef, work.visual?.hud?.globalVisualBaselineRef]) {
        if (ref) collect(ref);
      }
      loaded = true;
    }
    return refs.some((ref) => {
      if (!ref?.path) return false;
      if (paths.has(fileIdentityKey(repo, ref.path))) return true;
      // 只比较本次候选和同大小全局原图的实际字节，防止改名副本绕过独立制图要求。
      const file = repoPath(repo, ref.path).absolute;
      const stat = lstatSync(file, { throwIfNoEntry: false });
      if (!stat?.isFile() || !images.has(stat.size)) return false;
      const candidate = readFileSync(file);
      return images.get(stat.size).some(path => candidate.equals(readFileSync(repoPath(repo, path).absolute)));
    });
  };
}

/** 全局选稿只确认美术方向，模块送审与冻结都必须使用独立的设计成果。 */
export function assertIndependentModuleDrafts(repo, work, refs) {
  const isGlobalDraft = createGlobalDraftCheck(repo, work);
  if (isGlobalDraft(refs)) {
    throw new WorkflowError('阶段 4 全局稿仅作美术参考，不能用原稿或副本充当阶段 5 正式稿。请依据 V1 全部适用要素和程序化规则独立设计并送审。');
  }
}

/** 逐级复核工作项、基线及用户确认，防止同时替换图像和确认文件绕过冻结。 */
export function readFrozenVisualBaseline(repo, ref) {
  const path = verifyIdentity(repo, ref, '全局视觉基线');
  const record = readJson(repo, path, 'Global Visual Baseline');
  const reviewPath = verifyIdentity(repo, record.selectionReviewRef, '全局视觉基线选择确认');
  const review = readJson(repo, reviewPath, 'Global Visual Baseline 选择确认');
  if (record.designRoute === 'world-3d') {
    // 三维方向确认冻结规格文件，无需伪造候选图片；完整人工语义由路线合同核对。
    world3dFile(repo, record.directionRef, '3D 方向依据');
    world3dFile(repo, review.subjectRef, '3D 基线选择依据');
    if (repoPath(repo, review.subjectRef.path).relative !== repoPath(repo, record.directionRef.path).relative) throw new WorkflowError('3D 基线确认未绑定当前方向依据');
    return record;
  }
  const selected = record.designRoute === 'figma-app' ? [selectedFigmaCandidate(record)].filter(Boolean) : Array.isArray(record.candidates) ? record.candidates.filter((candidate) => candidate?.candidateId === record.selectedCandidateId) : [];
  if (selected.length !== 1 || !review.targetRef || repoPath(repo, review.targetRef).relative !== repoPath(repo, selected[0].path).relative) throw new WorkflowError('视觉基线确认图必须绑定已选择的候选');
  verifyIdentity(repo, { path: review.targetRef }, '视觉基线已确认候选');
  return record;
}
