import { readAppWorkshop } from './app-workshop-state.mjs';
import { workshopEditorScope } from './workshop-editor-tools.mjs';
import { pendingReviewSnapshot } from './workshop-pending-review.mjs';

/** 原总览或同工作项的审阅票据只提供聊天归属，材料和阶段由控制器重新核对。 */
export async function recheckOrcaReview(session, args, { dispatchTool, workshopEditor, orcaInbox, reviewIndex }) {
  const { sourceId, workspaceId, workItemPath, reviewId, recheckKey } = args;
  const { projectPath, orca } = session;
  if (!orca || !projectPath || workshopEditor.getSession(sourceId) !== session
    || typeof workItemPath !== 'string' || typeof reviewId !== 'string' || !/^project:[a-f0-9]{64}$/.test(reviewId)
    || typeof recheckKey !== 'string' || !/^[a-f0-9]{64}$/.test(recheckKey)) throw new Error('重新审阅身份无效');
  const source = await orcaInbox.get(projectPath, sourceId);
  const overview = session.scope.view === 'project-workshop.html';
  const projectId = overview ? session.snapshot.current?.projectId : source?.entry?.projectId;
  if (!projectId || !source?.workspaceIds.includes(workspaceId) || source.uri !== session.uri
    || source.sessionId.toLowerCase().replace(/^orca_session_id:/, '') !== orca.target
    || (!overview && source.entry.workItemPath !== workItemPath)) throw new Error('重新审阅超出原工坊会话范围');

  const owner = { scope: { view: 'project-workshop.html', projectPath }, snapshot: { current: { projectId } } };
  let tool;
  /** 记录服务端选中的展示工具，导航与由聊天发起的送审复用同一套登记逻辑。 */
  function dispatch(name, input, signal) {
    tool = { name, input };
    return dispatchTool(name, input, signal);
  }
  const { uri, snapshot } = await pendingReviewSnapshot(owner, { projectPath, workItemPath, reviewId, recheckKey },
    new AbortController().signal, dispatch);
  const scope = workshopEditorScope(uri, snapshot);
  if (!scope || !tool || snapshot.workItemPath !== workItemPath) throw new Error('当前审阅无法打开，请刷新工坊');
  const dashboard = readAppWorkshop(projectPath, { workItemPath });
  if (dashboard.current?.projectId !== projectId) throw new Error('当前项目已变化，请刷新工坊');
  const id = workshopEditor.register({ uri, snapshot, scope, projectPath });
  const child = workshopEditor.getSession(id);
  const focus = reviewIndex.register(tool.name, tool.input, child, dashboard);
  const entry = reviewIndex.decorate(dashboard).reviewEntries.find((item) => item.id === focus);
  if (!entry?.openable) throw new Error('当前审阅已变化，请刷新工坊');
  // 侧栏已经打开，只向原工作区发布票据，不再次打开面板或启动外部浏览器。
  const card = await workshopEditor.openInOrca(id, source.sessionId, orca.deliver);
  await orcaInbox.publish({ id, ...card, sessionId: source.sessionId, workspaceIds: [workspaceId], entry: { ...entry, projectId } });
  return { reviewId: id };
}
