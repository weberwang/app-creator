import { GAME_STACKS } from './constants.mjs';
import { DISPLAY_KINDS } from './change-groups.mjs';
import { WorkflowError } from './io.mjs';
import { requireOneOf, requireText } from './validation.mjs';
import { assertNoInlineInstances, assertProductionContainers } from './v3-dynamic-content.mjs';

/** 游戏和应用按交互职责划分组件，标签或控件换状态时保留原有结构和输入归属。 */
export const UI_COMPONENT_RULE = '界面按职责组织，禁止按状态拆分组件。每组 Tabs 或底部导航只用一个父容器，以当前选中项驱动样式和内容。禁止为每种选中结果复制整组控件再轮换显隐。';

/** 编辑器负责结构，运行时只决定实例生命周期。工坊确认后续作和普通阶段提示共用此规则。 */
export const EDITOR_DISPLAY_RULE = '项目有可视化编辑器时，按 skills/app-domain-toolkit/references/editor-display-authoring.md#编辑器优先 把固定结构保存在正式场景或可编辑模板中。弹窗、Toast 和列表条目按需实例化模板，禁止运行时逐个拼装固定控件。';

/** 编辑器原生结构的来源格式。业务脚本、截图与布局说明都不能替代正式源。 */
export const EDITOR_UI_SOURCES = {
  unity: /\.(?:unity|prefab|uxml)$/i,
  cocos: /\.(?:scene|prefab)$/i,
  roblox: /\.rbxlx?$/i,
};

/** 只有采用原生编辑器的正式显示组需要交接 V3 回读字段，其他项目按实际编辑工具分流。 */
export function editorGuidance(work, stage) {
  if (!work.visual || work.visual.designIntent === 'proposal' || !['V1', 'V2', 'V3'].includes(stage)) return;
  const native = Object.hasOwn(EDITOR_UI_SOURCES, work.stack);
  const step = {
    V1: '区分固定节点、按需实例和确需程序生成的内容，说明动态部分的依据。数值、显隐和适配变化复用原节点。',
    V2: '按组交接正式源、模板内部层级与宿主挂载点，不把空宿主当作界面交付。',
    V3: '先在编辑器中装配、保存并重开回读，再接入业务。工具不可用时不改用脚本补建。'
      + (native ? '按 skills/app-workflow-control/references/version-visual-gate.md#editor-sources 逐态提交 ui、hud 组的 observations[].editorSources。' : ''),
  }[stage];
  return EDITOR_DISPLAY_RULE + (native ? step : '未采用可视化编辑器时沿用本栈正式源。');
}

/** 技术栈不能决定用户拿什么设备操作。只有显式目标参与校验，专用设备可按实际能力选择。 */
const platforms = {
  mobile: { name: '移动端', preferred: ['touch'] },
  desktop: { name: '桌面端', preferred: ['pointer', 'keyboard'] },
  console: { name: '主机', preferred: ['gamepad'] },
  tv: { name: '电视', preferred: ['remote', 'gamepad'] },
  device: { name: '嵌入式设备', preferred: ['hardware', 'touch'] },
  other: { name: '其他平台', preferred: [] },
};

/** 工坊只用已知输入名称生成提示，不把任意方案文本当成卡片标记。 */
const controls = {
  touch: '触摸与手势', pointer: '鼠标或指针', keyboard: '键盘', gamepad: '手柄',
  remote: '遥控器', hardware: '硬件控件', other: '专用输入',
};

/** 静态展示和无界面服务无需声明输入。新增或改变操作时按目标设备一次约定主要方式。 */
export function assertUIPlan(plan, visible = true) {
  // 工坊可先展示只有目的说明的草案，正式冻结仍由 readModulePlan 核对完整条目和验收命令。
  if (!plan || typeof plan !== 'object' || Array.isArray(plan) || (plan.entries !== undefined && !Array.isArray(plan.entries))) {
    throw new WorkflowError('V1 模块方案或 entries 结构无效');
  }
  for (const entry of plan.entries ?? []) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new WorkflowError('V1 模块方案条目无效');
    if (entry.dynamic !== undefined || entry.inputTargets !== undefined) {
      throw new WorkflowError('V1 方案统一登记 inputTargets，容器制作细节 dynamic 仅在 V2 登记');
    }
    if (entry.assembly === undefined) continue;
    if (!visible || entry.kind !== 'element') throw new WorkflowError('V1 只在可见 element 标记数据容器');
    requireOneOf(entry.assembly, ['fixed', 'dynamic-container'], 'V1 ' + entry.id + ' 的 assembly');
  }
  if (plan.inputTargets === undefined) return;
  if (!visible || !Array.isArray(plan.inputTargets) || !plan.inputTargets.length) {
    throw new WorkflowError('V1 inputTargets 仅用于可见模块，须按实际操作设备登记');
  }
  const ids = new Set();
  for (const target of plan.inputTargets) {
    requireText(target?.id, 'V1 输入目标 id');
    const { id, platform, primary, interaction, reason } = target;
    if (id !== id.trim() || ids.has(id)) throw new WorkflowError('输入目标标识须唯一且无首尾空白 ' + id);
    ids.add(id);
    requireOneOf(platform, Object.keys(platforms), 'V1 目标平台 platform');
    requireOneOf(primary, Object.keys(controls), 'V1 主要输入 primary');
    requireText(interaction, 'V1 ' + id + ' 的操作和交互约定 interaction');
    // 允许触屏电脑、外接手柄等特殊配置，偏离平台常规输入时保留设备或用户需求依据。
    if (!platforms[platform].preferred.includes(primary) || reason !== undefined) {
      requireText(reason, 'V1 ' + id + ' 选择非常规主要输入的依据 reason');
    }
  }
}

/** 一套交互可跨多个组和状态复用，引用仍须能反查本组的实际输入目标。 */
function targetIds(value, allowed, label) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.length || new Set(value).size !== value.length) {
    throw new WorkflowError(label + ' 的 inputTargets 须为非空且不重复的标识数组');
  }
  for (const id of value) {
    if (!allowed.has(id)) throw new WorkflowError(label + ' 未登记输入目标 ' + id);
  }
  return value;
}

/** V1 的集合元素在 V2 只交接一组。将数据来源纳入正式依赖，以便数据变化自动追踪布局消费者。 */
export function assertUIProduction(repo, plan, data, { producing = false } = {}) {
  const planned = new Set(plan.entries.filter(row => row.assembly === 'dynamic-container').map(row => row.id));
  const targets = new Set((plan.inputTargets ?? []).map(target => target.id));
  const missing = new Set(targets);
  const kinds = new Map(data.groups.map(group => [group.id, group.kind]));
  const containers = [];
  for (const group of data.groups) {
    if (group.inputTargets !== undefined && !DISPLAY_KINDS.has(group.kind)) {
      throw new WorkflowError('V2 输入目标须绑定实际操作所在的 ui、hud 或 world 组');
    }
    for (const id of targetIds(group.inputTargets, targets, 'V2 ' + group.id)) missing.delete(id);
    // 场景内成组复制的三维实体也按数据集合核对，但不要求提供屏幕控件标注。
    const worldCollection = group.kind === 'world' && plan.entries.some(entry => entry.kind === 'element'
      && entry.displayRole === 'world' && entry.assembly === 'dynamic-container' && entry.id === group.id);
    if (!worldCollection && !['ui', 'hud'].includes(group.kind)) {
      if (group.assembly !== undefined || group.dynamic !== undefined) {
        throw new WorkflowError('数据容器只用于 ui 或 hud 组，世界装配沿用关卡合同');
      }
      continue;
    }
    if ((group.assembly === 'fixed' || group.assembly === undefined) && group.dynamic === undefined) {
      assertNoInlineInstances(group);
      continue;
    }
    if (group.assembly !== 'dynamic-container' || !planned.delete(group.id)) {
      throw new WorkflowError('V2 数据容器须匹配 V1 同名 dynamic-container 元素 ' + group.id);
    }
    containers.push(group);
  }
  if (planned.size) throw new WorkflowError('V2 缺少 V1 的数据容器 ' + [...planned].join('、'));
  if (missing.size) throw new WorkflowError('V2 缺少负责操作的显示组 ' + [...missing].join('、'));
  assertProductionContainers(repo, containers, { verifySamples: producing });
  for (const group of containers) {
    const source = group.dynamic.dataSource;
    // 局部派生数据由容器自身维护，不制造循环依赖，也不为了列表新建持久化实体。
    if (source !== group.id && (!group.dependsOn.includes(source) || !['data', 'service', 'logic', 'world'].includes(kinds.get(source)))) {
      throw new WorkflowError('V2 ' + group.id + ' 的 dataSource 须为自身或 dependsOn 中实际供数的组');
    }
  }
}

/** 复用带真实输出的逐组观察。空态和有内容的状态可以分开验证，输入覆盖按责任组汇总。 */
export function assertUIObservations(data, observations) {
  const targets = new Map();
  const remaining = new Map();
  const containers = new Set();
  for (const group of data.groups) {
    targets.set(group.id, new Set(group.inputTargets));
    remaining.set(group.id, new Set(group.inputTargets));
    if (group.assembly === 'dynamic-container') containers.add(group.id);
  }
  const populated = new Set();
  for (const row of observations) {
    const id = row.groupId;
    for (const target of targetIds(row.inputTargets, targets.get(id), 'V3 ' + id)) remaining.get(id).delete(target);
    if (row.itemCounts === undefined) continue;
    if (!containers.has(id) || !Array.isArray(row.itemCounts) || !row.itemCounts.length ||
        row.itemCounts.some(n => !Number.isSafeInteger(n) || n < 0)) {
      throw new WorkflowError('V3 itemCounts 仅用于数据容器，须记录实测的非负整数条目数量 ' + id);
    }
    if (row.itemCounts.some(n => n > 0)) populated.add(id);
  }
  for (const id of containers) {
    if (!populated.has(id)) throw new WorkflowError('V3 缺少数据容器实际生成条目的观察 itemCounts ' + id);
  }
  for (const [id, pending] of remaining) {
    if (pending.size) throw new WorkflowError('V3 ' + id + ' 缺少实际输入观察 ' + [...pending].join('、'));
  }
}

/** 只投影已登记的方案数量和接入计划，避免将计划实接误读为已经投放。 */
function placementSummary(placements) {
  if (!Array.isArray(placements) || !placements.length) return '';
  const simulated = placements.filter(point => point?.delivery === 'simulated').length;
  const live = placements.filter(point => point?.delivery === 'live').length;
  const counts = [simulated && '仅验证流程 ' + simulated + ' 个', live && '计划接入 ' + live + ' 个'].filter(Boolean);
  if (simulated + live !== placements.length) return '';
  return '盈利点位 ' + placements.length + ' 个（' + counts.join('、') + '）';
}

/** 汇总可核对的容器数量和主要操作，不输出文件路径、自由文本或未确认的运行结论。 */
export function summarizeUIPlan(plan) {
  const count = (plan.entries ?? []).filter(entry => entry.assembly === 'dynamic-container').length;
  const modes = new Set((plan.inputTargets ?? []).map(({ platform, primary }) => platforms[platform].name + ' · ' + controls[primary]));
  // 未开通入口也展示取舍结论，完整原因留在原方案，避免把自由文本混入摘要。
  const dispositions = new Map([['indirect', '涉及相邻模块或权益'], ['deferred', '暂缓'], ['not-applicable', '不适用'], ['disabled', '本版暂无商业化']]);
  const decision = dispositions.get(plan.monetizationAssessment?.decision);
  const placements = placementSummary(plan.placements) || (decision && '盈利评估：' + decision);
  if (!count && !modes.size && !placements) return null;
  const text = [placements, count && '数据容器 ' + count + ' 组', ...[...modes].slice(0, 6), modes.size > 6 && '共 ' + modes.size + ' 种操作环境']
    .filter(Boolean).join('，');
  return { title: '数据展示与操作', text };
}

/** 在已有阶段提示中分配制作和验证职责，复用宿主的展示层无需重复声明继承的交互。 */
export function uiGuidance(work, stage) {
  if (!work.visual || work.visual.designIntent === 'proposal' || work.workflowMode === 'light') return;
  // 灰盒可跳过正式美术流程，仍须在方案和实测中核对玩家能否独立操作。
  const game = GAME_STACKS.includes(work.stack);
  return {
    V1: UI_COMPONENT_RULE + (game ? '先按 skills/app-domain-toolkit/references/ui-game-copy.md#表达选择 设计场景与操作反馈。能直接发现的玩法不加说明，无字控件传 visibleText: []，保留读屏语义。' : '')
      + '按 skills/app-domain-toolkit/references/ui-copy-principles.md#minimum-information 逐状态为全部可见控件登记 controls，分开 semantic、presentation 和 accessibleName。同一信息只表达一次，使用正式方案文案，图文方向已定时填写 presentation.arrangement，同尺寸按钮共用 compactGroup。按 skills/app-workflow-control/references/ui-data-input.md 将数据生成的 UI、HUD 条目按集合标为 dynamic-container。新增交互按实际平台登记 inputTargets，移动端优先触摸与常用手势，保留简单操作入口。',
    V2: '同一控件沿用同一组件标识，只交付一套结构和局部状态差异。选中、禁用或冷却不另拆组件。'
      + '从 presentation 确定图形与唯一可见文字清单，交稿核对 observedVisibleText。按 skills/app-ui-layout/references/target-layout.md#compact-geometry 标记 compactFrame，直接原生实现登记 compactControls，按上下或左右排列复算净距和整体居中，多行登记 textLines。数据集合用原生容器和带稳定键的模板，按组绑定数据依赖与 inputTargets，处理重排、滚动和手势冲突，实例不单独拆图。',
    V3: (game ? '验证正常游玩无多余教学。已设计的临时引导只在长时间无有效操作时出现，完成或离开即撤。' : '')
      + '连续切换状态，核对同一父容器更新原控件，禁止按状态轮换整套组件或重复绑定事件。'
      + '逐态回读真实控件的图标、可见文字、stateFeedback 和读屏名称。在获准环境验证目标平台的主要操作、取消和焦点恢复，检查适用的空态、增删、重排和滚动。把实测 itemCounts、inputTargets 合入已有观察。按 skills/app-ui-layout/references/target-layout.md#compact-geometry 回读 controls[].layout 与各语言 localizedLayouts，动态数值可补测 valueLayouts。核对排列方向、间距、居中和越界。收到 layoutRepair 时在已批准范围内自行修正源布局并重新采集复验，不能改写读数。真机运行另需明确授权。',
    V4: '请用户结合实际界面确认图文层级、间距和信息是否清晰、简洁，操作对象、费用、条件和后果是否明确。',
  }[stage];
}
