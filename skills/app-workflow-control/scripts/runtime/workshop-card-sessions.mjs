import { randomBytes } from 'node:crypto';

/** 卡片只需要进程内快照与授权范围。Codex 无需创建浏览器凭据或启动 HTTP 服务。 */
export function createWorkshopCardSessions() {
  const sessions = new Map();
  return {
    /** 每次送审独立绑定原始资源和权限，后续操作不能通过界面参数改绑。 */
    register({ uri, snapshot, scope, projectPath }) {
      if (typeof uri !== 'string' || !uri.startsWith('ui://') || !snapshot || typeof snapshot !== 'object') {
        throw new Error('编辑器会话信息无效');
      }
      const id = randomBytes(32).toString('hex');
      sessions.set(id, { uri, snapshot, scope, projectPath, revision: 0 });
      return id;
    },

    /** 历史卡片的会话失效时拒绝操作，不为它重开外部页面。 */
    getSession(id) {
      const session = sessions.get(id);
      if (!session) throw new Error('编辑器会话不存在或已结束');
      return session;
    },

    /** 随 MCP 连接释放本次送审的全部快照。 */
    async close() {
      sessions.clear();
    },
  };
}
