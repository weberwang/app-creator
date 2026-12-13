import { randomBytes } from 'node:crypto';

/** 仅在当前进程内缓存界面快照，重连时从本地项目重新读取。 */
export function createWorkshopCardSessions() {
  const sessions = new Map();
  return {
    /** 每次送审独立绑定原始资源和权限，后续操作不能通过界面参数改绑。 */
    register({ uri, snapshot, scope, projectPath }, id = randomBytes(32).toString('hex')) {
      if (typeof uri !== 'string' || !uri.startsWith('ui://') || !snapshot || typeof snapshot !== 'object') {
        throw new Error('编辑器会话信息无效');
      }
      if (sessions.has(id)) throw new Error('工坊会话已登记');
      sessions.set(id, { uri, snapshot, scope, projectPath, revision: 0 });
      return id;
    },

    /** 已连接的卡片可直接复用当前快照。 */
    has(id) { return sessions.has(id); },

    /** 不重放失效子卡的提交，用户可以从恢复后的总览打开当前审阅。 */
    getSession(id) {
      const session = sessions.get(id);
      if (!session) throw new Error('请返回阶段详情重新打开待审卡。');
      return session;
    },

    /** 随 MCP 连接释放本次送审的全部快照。 */
    async close() {
      sessions.clear();
    },
  };
}
