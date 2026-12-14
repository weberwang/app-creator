import { fileIdentityKey, readJson, WorkflowError } from './io.mjs';
import { productionIdentity, validateProductionScope } from './production-scope.mjs';
import { assertDynamicContent } from './v3-dynamic-content.mjs';
import { verifyRevisionImage } from './v3-review-image.mjs';

/** 按正式世界维度确定搭建责任，不能从画面透视或引擎名称猜测。 */
export function sceneOwner(work) {
  if (work?.workItemType !== 'SCENE') return null;
  if (work.visual?.designRoute === 'world-2d') return 'level_designer_2d';
  if (work.visual?.designRoute === 'world-3d') return 'level_designer_3d';
  return null;
}

/** 核实卡片原图属于真实交接范围，避免用相同文件名或同图副本冒充。 */
function sameRef(repo, a, b) {
  return Boolean(a?.path && b?.path && a.sha256 === b.sha256 && fileIdentityKey(repo, a.path) === fileIdentityKey(repo, b.path));
}

/** 三维机位图只供搭景参考。只有已登记的 HUD 目标或独立二维稿可进入界面卡。 */
function assertWorld3DImage(repo, work, image) {
  const { hud, moduleDesignRef } = work.visual;
  if (hud?.targets?.some((target) => sameRef(repo, target.referenceTarget, image))) return;
  if (moduleDesignRef) {
    const design = readJson(repo, productionIdentity(repo, moduleDesignRef, '模块设计稿清单'), '模块设计稿清单');
    if (design.scene2dDesignRefs?.some((ref) => sameRef(repo, ref, image))) return;
  }
  throw new WorkflowError('三维搭景交给 level_designer_3d，只有已登记的 HUD 或独立二维稿可做界面拆解');
}

/** 场景由二维关卡设计师整体验收交接。沿用已有装配也要核对真实数据来源。 */
function checkWorld2D(repo, work, manifest, image) {
  const handoff = manifest.sceneHandoff;
  if (handoff?.owner !== sceneOwner(work) || Object.keys(handoff).some((key) => !['owner', 'assemblySource', 'levelData', 'ui'].includes(key))) {
    throw new WorkflowError('二维搭景须以 sceneHandoff 交给 level_designer_2d，不接受逐物件拆解');
  }
  if (handoff.ui !== (manifest.kind === 'native-handoff' ? 'none' : 'hud')) {
    throw new WorkflowError('sceneHandoff.ui 有界面填 hud 并只拆界面，无界面填 none 并使用原生交接');
  }
  const { assemblySource, levelData } = handoff;
  if (!['editor', 'level-data', 'mixed'].includes(assemblySource)) throw new WorkflowError('sceneHandoff.assemblySource 须说明实际装配来源');
  if (!work.visual.targets?.some((target) => sameRef(repo, target.referenceTarget, image))) {
    throw new WorkflowError('场景交接须由 approved-v2-source 引用已确认的二维目标图');
  }
  const ref = work.visual.sceneDesignRef;
  if (!ref || !manifest.items.some((item) => item.artifacts?.some((artifact) => sameRef(repo, ref, artifact)))) {
    throw new WorkflowError('场景交接的 artifacts 须包含当前二维场景设计依据 sceneDesignRef');
  }
  productionIdentity(repo, ref, '二维场景设计依据');
  if (work.visual.levelAssemblyRequired) {
    const plan = readJson(repo, productionIdentity(repo, work.visual.modulePlanRef, 'V1 关卡方案'), 'V1 关卡方案');
    const assembly = plan.levelAssembly;
    if (!assembly || (assembly.scope !== 'unchanged' && assembly.assemblySource !== assemblySource)) {
      throw new WorkflowError('场景交接装配来源须与 V1 一致');
    }
    const mode = validateProductionScope(repo, work)?.batch?.levelContent?.mode;
    if (assemblySource === 'editor' && ['configured', 'generated', 'mixed'].includes(mode)) {
      throw new WorkflowError('当前关卡批次包含动态内容，不能声明为纯编辑器布局');
    }
  }
  if (assemblySource === 'editor' ? levelData !== undefined : !levelData) {
    throw new WorkflowError('仅配置和混合装配须提供 sceneHandoff.levelData，固定搭景沿用编辑器源');
  }
  return levelData;
}

/** 场景交接和界面拆解共用一张原稿，但交接资料不进入编号、父子关系或锚点。 */
export function assertV3Scope(repo, work, manifest, model, reader) {
  const owner = sceneOwner(work);
  const native = manifest.kind === 'native-handoff';
  if (native && !owner) return;
  if (native && manifest.v3 !== undefined) throw new WorkflowError('纯场景交接不接收 v3 拆解或布局节点');
  if (owner && !native && (!model.elements.length || model.elements.some((entry) => entry.scope !== 'ui'))) {
    throw new WorkflowError('场景由 ' + owner + ' 负责，界面拆解项须声明 scope 为 ui，无界面时用 native-handoff');
  }
  const image = manifest.items.find((item) => item.id === 'approved-v2-source')?.image;
  // 当审阅标识就是已登记的目标时，不能用同一模块另一状态的合法原图替代当前目标。
  const targets = owner === 'level_designer_3d' ? work.visual.hud?.targets : work.visual?.targets;
  const target = targets?.find((entry) => entry.targetId === manifest.reviewId);
  if (!native && target?.referenceTarget && !sameRef(repo, target.referenceTarget, image)) {
    throw new WorkflowError('拆解须使用当前目标的 V2 原图，不能引用其他状态的底图');
  }
  if (model?.revised) verifyRevisionImage(repo, manifest, reader);
  if (owner === 'level_designer_3d' && !native) assertWorld3DImage(repo, work, image);
  if (owner !== 'level_designer_2d' && manifest.sceneHandoff !== undefined) {
    throw new WorkflowError('sceneHandoff 只用于二维世界，三维搭景沿用空间规格交接');
  }
  const levelData = owner === 'level_designer_2d' ? checkWorld2D(repo, work, manifest, image) : undefined;
  assertDynamicContent(repo, model ?? { elements: [] }, levelData);
}
