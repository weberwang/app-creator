import { APP_ART_REPAIR_RULE, APP_STYLE_STACKS, APP_TASK_RULE, ART_SOURCE_RULE, GAME_ART_REPAIR_RULE, GAME_STACKS, GAME_STYLE_RULE } from './constants.mjs';
import { DISPLAY_KINDS } from './change-groups.mjs';
import { WorkflowError } from './io.mjs';
import { requireText } from './validation.mjs';

/** 只核对明确选择的正向风格名称，不扫描否定描述、业务文案或用户反馈。 */
export function assertGameStyle(name) {
  requireText(name, '游戏模块正向画风名称 gameStyle');
  const key = name.normalize('NFKC').replace(/[\s._-]/gu, '');
  if (/saas|管理后台风|后台管理风|企业仪表盘风/iu.test(key)) throw new WorkflowError(GAME_STYLE_RULE);
}

/** 同一状态下的一个目标只能有一种来源，颜色接受统一透明度，禁止额外笔刷参数。 */
function artTargets(entries, label) {
  if (!Array.isArray(entries)) throw new WorkflowError(label + ' 须用 art 数组登记美术来源，无美术时填 []');
  const targets = new Map();
  for (const row of entries) {
    requireText(row?.target, label + ' 美术目标 target');
    const target = row.target.trim();
    if (target !== row.target || targets.has(target)) throw new WorkflowError(label + ' 美术目标须唯一且无首尾空白 ' + target);
    if (row.kind === 'solid' && typeof row.color === 'string' && /^#[\da-f]{6}(?:[\da-f]{2})?$/iu.test(row.color)
      && Object.keys(row).length === 3) {
      targets.set(target, row.color.toUpperCase());
    } else if (row.kind === 'asset' && Object.keys(row).length === 3 && typeof row.assetRef?.path === 'string'
    && row.assetRef.path.trim() && Object.keys(row.assetRef).length === 1) {
      targets.set(target, assetKey(row.assetRef));
    } else throw new WorkflowError(label + ' ' + target + ' 只能登记纯色 solid + color 或素材 asset + assetRef。' + ART_SOURCE_RULE);
  }
  return targets;
}

/** 保留路径两项身份，不能拿另一组件碰巧相同的内容替代本组文件。 */
export function assetKey(ref) {
  return ref.path;
}

/** V2 按消费组核对实际导入输出。允许多个组依赖同一素材组，不重复制作或导入。 */
export function assertArtProduction(work, plan, imported) {
  if (work.visual && GAME_STACKS.includes(work.stack)) assertGameStyle(plan.gameStyle);
  const assets = new Set(plan.groups.filter(group => group.kind === 'asset').map(group => group.id));
  for (const group of plan.groups) {
    if (!DISPLAY_KINDS.has(group.kind)) {
      if (group.art !== undefined) throw new WorkflowError('仅显示组可登记 art ' + group.id);
      continue;
    }
    const targets = artTargets(group.art, 'V2 ' + group.id);
    const owners = [group.id, ...(group.dependsOn ?? []).filter(id => assets.has(id))];
    for (const [target, key] of targets) {
      if (!key.startsWith('#') && !owners.some(id => imported.get(id)?.has(key))) {
        throw new WorkflowError('V2 美术目标未绑定本组或直接依赖素材组的导入输出 ' + group.id + '/' + target);
      }
    }
  }
}

/** V3 从原有逐状态观察汇总真实消费。同一目标可重复出现，只要求覆盖一次，任何一次不符都拒绝。 */
export function assertArtObservations(work, plan, observations) {
  if (work.visual && GAME_STACKS.includes(work.stack)) assertGameStyle(plan.gameStyle);
  const expected = new Map();
  const missing = new Map();
  for (const group of plan.groups) {
    if (!DISPLAY_KINDS.has(group.kind)) continue;
    const targets = artTargets(group.art, 'V2 ' + group.id);
    expected.set(group.id, targets);
    missing.set(group.id, new Set(targets.keys()));
  }
  for (const row of observations) {
    if (row.art === undefined) continue;
    const targets = expected.get(row.groupId);
    if (!targets) throw new WorkflowError('V3 非显示组不能登记美术观察 ' + row.groupId);
    for (const [target, key] of artTargets(row.art, 'V3 ' + row.groupId)) {
      if (targets.get(target) !== key) throw new WorkflowError('V3 美术来源或纯色与 V2 不一致 ' + row.groupId + '/' + target);
      missing.get(row.groupId).delete(target);
    }
  }
  for (const [id, targets] of missing) {
    if (targets.size) throw new WorkflowError('V3 缺少美术目标的运行观察 ' + id + '/' + [...targets].join('、'));
  }
}

/** 退回和续办按同一产品类型定位设计偏差，不在确认后的拆件步骤调用。 */
export function artRepairGuidance(stack) {
  if (GAME_STACKS.includes(stack)) return GAME_ART_REPAIR_RULE;
  return APP_STYLE_STACKS.includes(stack) ? APP_ART_REPAIR_RULE : '';
}

/** 只在正式显示模块下发美术任务，数据扩关、无界面服务无需创建视觉资料。 */
export function moduleArtGuidance(work, phase) {
  if (!work.visual) return;
  const game = GAME_STACKS.includes(work.stack);
  const app = APP_STYLE_STACKS.includes(work.stack) && work.visual.designIntent !== 'proposal';
  // V4 只给人工查看要点，不能在待验收时再次派发制作任务。
  if (phase === 'V4' && app) {
    return '请用户按目标显示尺寸完成一次常用任务，确认能否找到入口、读全关键信息、判断结果，适用时能否从中断处继续。';
  }
  if (phase === 'V4' && game && work.visual.designIntent !== 'proposal') {
    return '请用户按目标显示尺寸判断第一眼看见什么、哪里可操作、状态能否区分。适用时结合连续操作片段检查遮挡、反馈叠加与收尾。';
  }
  if (!['V1', 'V2', 'V3'].includes(phase)) return;
  const step = {
    V1: '区分纯色底、原生文字与需交付的美术素材。替换时先核对布局、尺寸、位置和热区。',
    V2: '按 skills/app-workflow-control/references/version-visual-gate.md#module-art 在每个 ui、hud、world 组登记 art 和导入依据。' + (game ? '分组文件顶层填 gameStyle。' : ''),
    V3: '从实际消费者回读纯色色值及素材路径，在 observations[].art 覆盖已登记的目标，视觉结果交用户验收。',
  }[phase];
  if (!game && !app) return ART_SOURCE_RULE + step;
  const art = game ? {
    V1: '从核心动作确定各状态的视线落点、可操作线索及危险出现时的优先级。',
    V2: '按 skills/app-asset-workflow/references/game-art-direction.md#game-art-readability 核对最小显示尺寸的关键轮廓、背景留白、跨页风格和可独立还原的变化部分。',
    V3: '按实际镜头与视口核对裁切和遮挡。区分常态、普通反馈和关键事件，按需提供连发与中断恢复片段供用户检查。',
  }[phase] : {
    V1: APP_TASK_RULE + '按实际业务区分空内容、等待、权限受限、失败与恢复，保留必要条件和后果。',
    V2: '跨页复用字阶、功能色、图标和控件变体。采用底部导航时，整页预览复用公共底栏，内容区不重复出图或切件。已确认稿只核对还原与适配，不重排层级。',
    V3: '在获准环境按任务检查适用的长内容、窄屏、字号放大、键盘遮挡、焦点顺序、报错后输入保留和重试结果。'
      + '涉及底部导航时，往返切换标签、重复点选并从详情返回，核对只有一套导航、选中项与内容一致、返回栈不重复且页面状态按约定恢复。',
  }[phase];
  return (game ? GAME_STYLE_RULE : '') + ART_SOURCE_RULE + step + art;
}
