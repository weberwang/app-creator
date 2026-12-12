// 仅原卡使用会话能力读取刷新通知。检查版本不会重新读取项目、送审或打开窗口。
export const refreshReader = {
  name: 'read_workshop_refresh', title: '等候工坊刷新', description: '原卡只读等待新一次刷新。',
  annotations: { readOnlyHint: true }, _meta: { ui: { visibility: ['app'] } },
  inputSchema: { type: 'object', additionalProperties: false, required: ['editorId', 'revision'],
    properties: { editorId: { type: 'string', pattern: '^[a-f0-9]{64}$' }, revision: { type: 'integer', minimum: 0 } } },
};

/** 身份只从宿主元数据和已核验的项目确定，不能用请求编号或消息数量猜测新一轮。 */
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

  /** 只向持有原卡随机标识的客户端返回变更，过期卡停止等待；一次仅保留一个等待者。 */
  async function read({ editorId, revision }, signal) {
    if (!Number.isSafeInteger(revision) || revision < 0) throw new Error('刷新序号无效');
    const state = editors.get(editorId);
    if (!state) return { revision, retired: true };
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

  return { publish, read, has: ({ key }) => active.has(key) };
}
