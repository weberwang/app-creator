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

    /** 仅记录原卡窗口的占用标记，同一审阅的多个窗口分别释放，不接收表单或附件。 */
    setEditing(id, editing, draftId) {
      const session = sessions.get(id);
      if (!session?.scope?.inlineReview || !session.scope.token || !session.projectPath
        || !session.workItemPath || !session.reviewId || typeof editing !== 'boolean'
        || typeof draftId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/u.test(draftId)) {
        throw new Error('未能核对当前审阅窗口，请返回工坊核对。');
      }
      session.editingDrafts ??= new Set();
      if (editing) session.editingDrafts.add(draftId);
      else session.editingDrafts.delete(draftId);
      return { editing };
    },

    /** 仅按服务端开卡时已核验的项目、工作项和可选审阅身份查询。 */
    hasEditing(projectPath, workItemPath, reviewId) {
      for (const session of sessions.values()) {
        if (session.editingDrafts?.size && session.projectPath === projectPath && session.workItemPath === workItemPath
          && (reviewId === undefined || reviewId === session.reviewId)) return true;
      }
      return false;
    },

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
