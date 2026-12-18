import { watchWorkshopStages } from './workshop-file-events.mjs';
import { readWorkshopStageStamp } from './app-workshop-state.mjs';

/** 复用原卡订阅报活，给客户端 45 秒的断线判定留出传输和调度时间。 */
const HEARTBEAT_MS = 25_000;

/** 原卡挂起一次等待请求，收到送审、文件变更或空闲心跳时返回。 */
export const refreshReader = {
  name: 'read_workshop_refresh', title: '等候工坊刷新', description: '原卡只读等待新一次刷新。',
  annotations: { readOnlyHint: true }, _meta: { ui: { visibility: ['app'] } },
  inputSchema: { type: 'object', additionalProperties: false, required: ['revision'],
    properties: { editorId: { type: 'string', minLength: 1 }, revision: { type: 'integer', minimum: 0 },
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

  /** 仅接回当前连接尚未展示的项目，首次订阅时主动通知原卡重新读取项目。 */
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
      old.wake?.();
      return true;
    }
    const editorId = open();
    if (old) {
      editors.delete(old.editorId);
      old.notice = { retired: true, revision: old.notice.revision };
      old.wake?.();
    }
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
    catch { return false; } // 目录切换或临时不可读时保留现状，下次变更时重试。
    if (stageStamp === watch.stageStamp) return false;
    watch.stageStamp = stageStamp;
    state.notice = { revision: state.notice.revision + 1, stageStamp };
    return true;
  }

  /** 每个总览只保留一个等待者，被替换的监听释放文件句柄，不影响用户手动查看项目。 */
  async function read({ editorId, revision }, signal) {
    if (!Number.isSafeInteger(revision) || revision < 0) throw new Error('刷新序号无效');
    const state = editors.get(editorId);
    if (!state) return { revision, retired: true };
    if (state.resumed) {
      // 客户端可能已消费过多次刷新，重连后的通知必须严格大于它持有的序号。
      state.resumed = false;
      state.notice.revision = Math.max(state.notice.revision, revision + 1);
    }
    if (revision !== state.notice.revision) return state.notice;
    signal.throwIfAborted();
    state.wake?.();
    const heartbeat = await new Promise((resolve) => {
      let close;
      // 仅空闲到期返回心跳。等待者被替换、取消或收到真实通知都要停止原计时。
      const timer = setTimeout(() => finish(true), HEARTBEAT_MS);
      timer.unref?.();
      /** 显式刷新、重开及取消请求都要释放监听，避免旧卡继续响应文件变动。 */
      function finish(idle) {
        clearTimeout(timer);
        close?.();
        signal.removeEventListener('abort', finish);
        state.wake = undefined;
        resolve(idle === true);
      }
      /** 首次挂载和重连时先监听再比对，覆盖两次订阅之间发生的更新。 */
      function check() {
        if (stageChanged(state)) finish();
      }
      if (state.watch?.stageStamp) close = watchWorkshopStages(state.watch, check);
      state.wake = finish;
      signal.addEventListener('abort', finish, { once: true });
      check();
    });
    // 不复制旧通知的焦点和交接回执。到期与真实更新重叠时优先交付新版本。
    if (heartbeat && !state.notice.retired && state.notice.revision === revision) return { revision, heartbeat: true };
    return state.notice;
  }

  /** 聊天决定可能只更新审阅槽。唤醒同一项目已有窗口，不切换其工作项、抢焦点或重新开卡。 */
  function notify(dashboard, reviewChange) {
    for (const state of active.values()) {
      if (state.watch?.project?.path !== dashboard.project.path || state.watch.projectId !== dashboard.current?.projectId) continue;
      state.notice = { revision: state.notice.revision + 1, ...(reviewChange && { reviewChange }) };
      state.wake?.();
    }
  }

  return { publish, read, resume, notify, has: ({ key }) => active.has(key) };
}
