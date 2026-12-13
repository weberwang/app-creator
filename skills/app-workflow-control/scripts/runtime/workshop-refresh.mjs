// 连接丢失时用项目路径重新定位，平时仅等待刷新序号变化。
export const refreshReader = {
  name: 'read_workshop_refresh', title: '等候工坊刷新', description: '原卡只读等待新一次刷新。',
  annotations: { readOnlyHint: true }, _meta: { ui: { visibility: ['app'] } },
  inputSchema: { type: 'object', additionalProperties: false, required: ['revision'],
    properties: { editorId: { type: 'string', minLength: 1 }, revision: { type: 'integer', minimum: 0 },
      projectPath: { type: 'string' }, workItemPath: { type: 'string' } } },
};

/** 对话与项目只用于分发刷新通知，不参与本地审阅的打开条件。 */
export function workshopTurn(meta, orca, dashboard) {
  const thread = orca?.sessionId.toLowerCase().replace(/^orca_session_id:/, '')
    ?? meta?.['codex/thread-id'] ?? meta?.threadId ?? process.env.CODEX_THREAD_ID;
  const turn = meta?.['codex/turn-id'] ?? meta?.turnId;
  const path = dashboard.project.path;
  const key = JSON.stringify([thread, process.platform === 'win32' ? path.toLowerCase() : path, dashboard.current?.projectId]);
  return { key, turn };
}

/** 只在当前 MCP 连接内保留各项目最近一次展示。无轮次信息时沿用当前会话，直到明确重开。 */
export function createWorkshopRefresh() {
  const active = new Map();
  const editors = new Map();

  /** 仅接回当前连接尚未展示的项目，第一次轮询主动通知原卡重新读取项目。 */
  function resume(key, editorId) {
    if (active.has(key) || editors.has(editorId)) return false;
    const state = { editorId, resumed: true, notice: { revision: 0, reconnected: true } };
    active.set(key, state);
    editors.set(editorId, state);
    return true;
  }

  /** 同步登记成功结果，避免并发完成的两次送审同时认领首开。 */
  function publish({ key, turn }, { reopen, silent }, open, update) {
    const old = active.get(key);
    if (silent && !old) throw new Error('当前对话尚未打开该项目的工坊');
    if (old && !reopen && (silent || old.turn === turn)) {
      old.turn = turn;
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
    const state = { turn, editorId, notice: { revision: 0 } };
    active.set(key, state);
    editors.set(editorId, state);
    return false;
  }

  /** 每个总览只保留一个等待者，被替换的监听停止轮询，不影响用户手动查看项目。 */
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
    await new Promise((resolve) => {
      /** 响应更新、取消或超时后及时释放监听，空闲期间不触发业务刷新。 */
      function finish() {
        clearTimeout(timer);
        signal.removeEventListener('abort', finish);
        state.wake = undefined;
        resolve();
      }
      const timer = setTimeout(finish, 12000);
      timer.unref();
      state.wake = finish;
      signal.addEventListener('abort', finish, { once: true });
    });
    return state.notice;
  }

  return { publish, read, resume, has: ({ key }) => active.has(key) };
}
