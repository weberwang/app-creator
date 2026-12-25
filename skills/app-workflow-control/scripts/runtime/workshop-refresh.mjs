import { readWorkshopStageStamp } from './app-workshop-state.mjs';

/** 原卡按当前序号即时查询送审和文件变化。 */
export const refreshReader = {
  name: 'read_workshop_refresh', title: '检查工坊更新', description: '原卡只读查询当前刷新序号和变化。',
  annotations: { readOnlyHint: true }, _meta: { ui: { visibility: ['app'] } },
  inputSchema: { type: 'object', additionalProperties: false, required: ['revision'],
    properties: { noticeOnly: { type: 'boolean', description: '等待已发送的改进请求时只核对已登记的刷新序号。' },
      editorId: { type: 'string', minLength: 1 }, revision: { type: 'integer', minimum: 0 },
      projectPath: { type: 'string' }, workItemPath: { type: 'string' } } },
};

/** 对话与项目只用于分发刷新通知，不参与本地审阅的打开条件。 */
export function workshopTurn(meta, dashboard) {
  const thread = meta?.['codex/thread-id'] ?? meta?.threadId ?? process.env.CODEX_THREAD_ID;
  const turn = meta?.['codex/turn-id'] ?? meta?.turnId;
  const path = dashboard.project.path;
  const key = JSON.stringify([thread, process.platform === 'win32' ? path.toLowerCase() : path, dashboard.current?.projectId]);
  // 仅保留原卡的可信定位和版本。
  const watch = { project: dashboard.project, projectId: dashboard.current?.projectId, selection: dashboard.selection,
    current: { path: dashboard.current?.path }, stageStamp: dashboard.stageStamp };
  return { key, turn, watch };
}

/** 只在当前 MCP 连接内保留各项目最近一次展示。无轮次信息时沿用当前会话，直到明确重开。 */
export function createWorkshopRefresh() {
  const active = new Map();
  const editors = new Map();

  /** 仅接回当前连接尚未展示的项目，首次查询时通知原卡重新读取项目。 */
  function resume({ key, watch }, editorId) {
    if (active.has(key) || editors.has(editorId)) return false;
    const state = { editorId, watch, resumed: true, notice: { revision: 0, reconnected: true } };
    active.set(key, state);
    editors.set(editorId, state);
    return true;
  }

  /** 同步登记成功结果，避免并发完成的两次送审同时认领首开。 */
  function publish({ key, turn, watch }, { reopen, silent }, open, update) {
    const old = active.get(key);
    if (silent && !old) throw new Error('当前对话尚未打开该项目的工坊');
    if (old && !reopen && (silent || old.turn === turn)) {
      old.turn = turn;
      old.watch = watch;
      old.notice = { ...update, revision: old.notice.revision + 1 };
      return true;
    }
    const editorId = open();
    if (old) editors.delete(old.editorId);
    const state = { turn, editorId, watch, notice: { revision: 0 } };
    active.set(key, state);
    editors.set(editorId, state);
    return false;
  }

  /** 后台变化只通知重读，不沿用上次送审的定位、回执或开卡指令。 */
  function stageChanged(state) {
    const { watch } = state;
    if (!watch?.stageStamp) return false;
    let stageStamp;
    try { stageStamp = readWorkshopStageStamp(watch); }
    catch { return false; } // 目录切换或临时不可读时保留现状，下次查询重试。
    if (stageStamp === watch.stageStamp) return false;
    watch.stageStamp = stageStamp;
    state.notice = { revision: state.notice.revision + 1, stageStamp };
    return true;
  }

  /** 只按原卡身份查询，已消费的通知不再携带焦点或交接回执。 */
  async function read({ editorId, revision, noticeOnly }, signal) {
    if (!Number.isSafeInteger(revision) || revision < 0) throw new Error('刷新序号无效');
    signal.throwIfAborted();
    const state = editors.get(editorId);
    if (!state) return { revision, changed: false, retired: true };
    if (state.resumed) {
      // 客户端可能已消费过多次刷新，重连后的通知必须严格大于它持有的序号。
      state.resumed = false;
      state.notice.revision = Math.max(state.notice.revision, revision + 1);
    }
    // 先交付已登记的送审或聊天决定，避免同一次查询的文件变化覆盖焦点和回执。
    // 改进期间的短时查询只看内存序号，不能反复扫描项目文件或触发阶段详情加载。
    if (revision === state.notice.revision && (noticeOnly || !stageChanged(state))) return { revision, changed: false };
    return { ...state.notice, changed: true };
  }

  /** 聊天决定可能只更新审阅槽。给同一项目已有窗口登记变化，不切换工作项、抢焦点或重新开卡。 */
  function notify(dashboard, reviewChange) {
    for (const state of active.values()) {
      if (state.watch?.project?.path !== dashboard.project.path || state.watch.projectId !== dashboard.current?.projectId) continue;
      state.notice = { revision: state.notice.revision + 1, ...(reviewChange && { reviewChange }) };
    }
  }

  /** 复用回执仅携带目标编辑器和序号，供原卡过滤重复消息。 */
  function current({ key }) {
    const state = active.get(key);
    if (state) return { editorId: state.editorId, revision: state.notice.revision };
  }

  return { publish, read, resume, notify, current, has: ({ key }) => active.has(key) };
}
