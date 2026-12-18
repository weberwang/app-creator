import { GAME_STACKS } from './constants.mjs';
import { WorkflowError } from './io.mjs';
import { assertPlayerNotice } from './module-feedback.mjs';
import { requireText } from './validation.mjs';

/** 由真实显示层身份决定并发语义，普通页面及非游戏项目不采用游戏实例策略。 */
export function assertGameOverlay(work, plan) {
  if (!GAME_STACKS.includes(work.stack) || work.visual?.designIntent === 'proposal') return;
  const spec = plan.overlay;
  if (work.workItemType !== 'DISPLAY_LAYER') {
    if (spec !== undefined) throw new WorkflowError('游戏弹窗和 Toast 必须交给独立 DISPLAY_LAYER');
    return;
  }
  const { objectId, hostId, layerType } = work.visual ?? {};
  const group = plan.groups.find(row => row.id === spec?.groupId);
  if (!spec || !group || !['ui', 'hud'].includes(group.kind) || !objectId || !hostId
      || !['modal', 'popup', 'drawer', 'toast'].includes(layerType)
      || spec.objectId !== objectId || spec.hostId !== hostId || spec.layerType !== layerType) {
    throw new WorkflowError('V2 overlay 必须绑定当前游戏显示层、宿主和实际 UI 组');
  }
  if (spec.load !== 'on-demand' || !['template', 'none'].includes(spec.cache) || spec.dispose !== 'destroy'
      || spec.concurrency !== (layerType === 'toast' ? 'parallel' : 'single')
      || Object.keys(spec).some(key => !['groupId', 'objectId', 'hostId', 'layerType', 'load', 'cache', 'dispose', 'concurrency'].includes(key))) {
    throw new WorkflowError('游戏弹窗单实例、Toast 并发，须按需加载、仅可缓存模板、结束销毁实例');
  }
  return spec;
}

/** 追踪单一宿主和对象的真实事件，实例标识销毁后也不得再次使用。 */
function replayOverlay(spec, trace) {
  const toast = spec.layerType === 'toast';
  const active = new Map(), requests = new Set(), instances = new Set(), duplicates = new Set();
  let loaded = false, overlap = false, exited = false, closed = false, reopened = false;
  if (trace?.hostId !== spec.hostId || trace.objectId !== spec.objectId || trace.layerType !== spec.layerType
      || trace.initialChildren !== 0 || trace.initialInstances !== 0 || trace.finalChildren !== 0 || trace.finalInstances !== 0
      || !Array.isArray(trace.events)) {
    throw new WorkflowError('V3 overlayTrace 须绑定实际宿主和显示层，初始与退出后子节点及存活实例数均为零');
  }
  for (const [index, event] of trace.events.entries()) {
    const label = 'V3 overlayTrace 第 ' + (index + 1) + ' 条';
    const { action, requestId, instanceId } = event ?? {};
    const current = active.get(requestId);
    if (exited && action !== 'destroy') throw new WorkflowError(label + ' 宿主退出后不得继续展示或创建');
    if (action === 'host-exit') {
      // 退出时仍有活实例才能实际验证宿主清理；在途加载随宿主失效。
      if (![...active.values()].some(row => row.phase === 'shown')) throw new WorkflowError(label + ' 须在显示中验证宿主退出');
      exited = true;
      for (const [id, row] of active) if (!row.instanceId) active.delete(id);
      continue;
    }
    requireText(requestId, label + ' requestId');
    if (action === 'request' || action === 'duplicate') {
      if (requests.has(requestId)) throw new WorkflowError(label + ' 请求身份重复');
      requests.add(requestId);
      if (action === 'duplicate') {
        const owner = active.get(event.ownerRequestId);
        if (toast || !owner || instanceId !== undefined) throw new WorkflowError(label + ' 只能拦截同一弹窗的重复请求');
        duplicates.add(owner.phase);
        continue;
      }
      if (!toast && active.size) throw new WorkflowError(label + ' 同一弹窗从加载到销毁不得重复打开');
      if (instanceId !== undefined) throw new WorkflowError(label + ' 触发前不得预建实例');
      if (toast) requireText(event.messageKey, label + ' Toast 文案键');
      active.set(requestId, { phase: 'loading', messageKey: event.messageKey });
      continue;
    }
    if (!current) throw new WorkflowError(label + ' 必须先有有效打开请求，禁止预载和失效回调');
    if (action === 'cancel' || action === 'failed') {
      // 取消只释放当前仍在加载的请求，迟到的完成回调不能重新取得这个身份。
      if (current.phase !== 'loading' || instanceId !== undefined) throw new WorkflowError(label + ' 只能取消未完成的加载');
      active.delete(requestId);
      continue;
    }
    if (action === 'loaded' || action === 'cached') {
      if (current.phase !== 'loading' || instanceId !== undefined
          || (action === 'cached' && (!loaded || spec.cache !== 'template'))) {
        throw new WorkflowError(label + ' 只能在首次加载成功后命中模板缓存');
      }
      loaded = true;
      current.phase = 'ready';
      continue;
    }
    requireText(instanceId, label + ' instanceId');
    if (action === 'create') {
      if (current.phase !== 'ready' || instances.has(instanceId)) throw new WorkflowError(label + ' 须从就绪模板创建全新实例，禁止复用实例');
      instances.add(instanceId);
      current.instanceId = instanceId;
      current.phase = 'enter';
      continue;
    }
    if (current.instanceId !== instanceId) throw new WorkflowError(label + ' 回调与实例错绑');
    if (action === 'shown' && current.phase === 'enter') {
      // 同一文案必须真正同时显示，连续入队后依次播放不能证明并发。
      if (toast) {
        assertPlayerNotice(event.text, current.messageKey, label);
        current.text = event.text;
        if ([...active.values()].some(row => row.phase === 'shown' && row.text === current.text)) overlap = true;
      }
      if (closed) reopened = true;
      current.phase = 'shown';
    } else if (action === 'close' && current.phase === 'shown') {
      current.phase = 'closing';
    } else if (action === 'destroy' && (current.phase === 'closing' || exited)) {
      active.delete(requestId);
      if (!exited) closed = true;
    } else throw new WorkflowError(label + ' 实例须按创建、显示、退场和销毁顺序执行，禁止隐藏或入池');
  }
  if (!exited || active.size || !closed) throw new WorkflowError('V3 须验证正常结束、宿主退出和全部实例销毁');
  if (toast && !overlap) throw new WorkflowError('V3 Toast 须验证相同文案独立实例同时显示');
  if (!toast && (!reopened || !['loading', 'enter', 'shown', 'closing'].every(phase => duplicates.has(phase)))) {
    throw new WorkflowError('V3 弹窗须验证加载、入场、显示、退场期间重复请求被拦截以及销毁后重开');
  }
}

/** 只接受所属组绑定独立运行输出的完整轨迹，不从不同状态或其他宿主拼接。 */
export function assertGameOverlayRun(work, plan, observations) {
  const spec = assertGameOverlay(work, plan);
  if (!spec) return;
  const rows = observations.filter(row => row.overlayTrace !== undefined);
  if (!rows.length || rows.some(row => row.groupId !== spec.groupId)) {
    throw new WorkflowError('V3 缺少当前游戏显示组的 overlayTrace 生命周期实测');
  }
  for (const row of rows) replayOverlay(spec, row.overlayTrace);
}
