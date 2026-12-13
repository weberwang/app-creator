import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';

const CHUNK_SIZE = 256 * 1024;
const INLINE_LIMIT = 600 * 1024;
const MAX_TRANSFERS = 8;
const MAX_TRANSFER_SIZE = CHUNK_SIZE * 32;
// 专用审阅按需读取模型等二进制资源，分片仍受会话和总量限制。
const MAX_REVIEW_TRANSFER_SIZE = CHUNK_SIZE * 96;
const TRANSFER_LIFETIME_MS = 2 * 60 * 1000;
const WORKSHOP_EDITS = new Set(['preview_app_workshop_review_reset', 'apply_app_workshop_review_reset',
  'preview_app_workshop_reset', 'apply_app_workshop_reset', 'save_platform_release', 'request_platform_release_action',
  'read_platform_materials_archive', 'read_workshop_images', 'request_workshop_image', 'read_workshop_tracking', 'save_workshop_tracking', 'read_workshop_history']);

/** 检查票据是否仍属于当前证据轮次，防止同阶段重置后通过侧栏再次打开旧稿。 */
function currentTicket(entry, dashboard) {
  return !entry || (entry.projectId === dashboard.current?.projectId && (entry.workItemPath === '@project'
    || dashboard.workItems.some((work) => work.path === entry.workItemPath && work.reviewRound === entry.reviewRound)));
}

/** 只把当前项目已登记的稿件投影到阶段导航。票据路径和会话令牌始终留在 worker 内。 */
function workshopEntries(tickets, dashboard) {
  const entries = [];
  const seen = new Set();
  for (const { id, title, entry } of tickets.toSorted((a, b) =>
    (b.entry?.sentAt ?? b.createdAt) - (a.entry?.sentAt ?? a.createdAt))) {
    if (!entry || !currentTicket(entry, dashboard) || !dashboard.stages.some((stage) => stage.id === entry.stageId)) continue;
    if (entry.key && seen.has(entry.key)) continue;
    if (entry.key) seen.add(entry.key);
    const { stageId, workItemPath, visualStage, kind, decision } = entry;
    const work = dashboard.workItems.find((item) => item.path === workItemPath);
    if (workItemPath !== '@project' && (!work || work.projectId !== entry.projectId || work.stageId !== stageId || work.state === 'COMPLETE'
      || work.staleStageIds?.includes(stageId) || (visualStage && work.visualStage && work.visualStage !== visualStage))) continue;
    entries.push({ id, title, stageId, workItemPath, visualStage, kind, decision,
      openable: decision === 'PENDING' && entry.openable === true });
  }
  return entries;
}

/** 运行时由构建器固定，避免依赖工作区路径或当前 Codex 缓存。 */
async function loadRuntime() {
  const { workshopSkillsPath } = await import('./runtime-location.mjs');
  const runtimePath = join(workshopSkillsPath, 'app-workflow-control', 'scripts', 'runtime');
  const load = (name) => import(pathToFileURL(join(runtimePath, name)).href);
  const [workshop, inbox, editorTools, pendingReview] = await Promise.all([
    load('app-workshop-tools.mjs'),
    load('workshop-orca-panel-inbox.mjs'),
    load('workshop-editor-tools.mjs'),
    load('workshop-pending-review.mjs'),
  ]);
  return { ...workshop, ...inbox, ...editorTools, ...pendingReview };
}

/** 只有同一份稿件和审阅轮次的真实快照才能作为总览入口。 */
function samePendingReview(expected, actual) {
  if (!actual || actual.projectPath !== expected.projectPath || actual.workItemPath !== expected.workItemPath
    || actual.decision && actual.decision !== 'PENDING' || actual.finalizedAt) return false;
  if (expected.researchContext?.planRef) {
    const left = expected.researchContext.planRef;
    const right = actual.researchContext?.planRef;
    return expected.reviewVersion === actual.reviewVersion && left.path === right?.path && left.sha256 === right?.sha256;
  }
  if (typeof expected.planSha256 === 'string') return expected.token === actual.token && expected.planSha256 === actual.planSha256;
  return typeof expected.reviewVersion === 'string' && expected.reviewVersion === actual.reviewVersion
    && expected.stage === actual.stage && expected.kind === actual.kind;
}

/** 面板以当前工作区为界，浏览流程与处理聊天送审共用传输通道。 */
export function createWorkshopPanel(orca, resolveRuntime = loadRuntime) {
  let runtime;
  let inbox;
  let selection;
  const transfers = new Map();

  /** 同时校验焦点和来源机器，避免将远程项目路径解释成本机路径。 */
  async function selectedWorkspace(expectedId) {
    const context = await orca.host.call('workspace.readContext', {});
    if (!context?.workspaceId) throw new Error('请先在 Orca 中打开项目。');
    if (expectedId && expectedId !== context.workspaceId) throw new Error('当前项目已切换，请刷新后重试。');
    const { workspaces } = await orca.host.call('workspace.list', {});
    const workspace = workspaces.find((item) => item.id === context.workspaceId);
    if (!workspace) throw new Error('无法找到当前项目，请刷新后重试。');
    if (workspace.hostId && workspace.hostId !== 'local') throw new Error('请在项目所在的本机 Orca 中打开工坊。');
    if (typeof workspace.path !== 'string' || !workspace.path) throw new Error('当前项目没有可用目录。');
    // WSL 共享目录属于另一套运行环境，不能用 Windows 本机文件语义处理。
    if (/^[\\/]{2}wsl(?:\.localhost|\$)[\\/]/i.test(workspace.path)) {
      throw new Error('请在项目所在的本机 Orca 中打开工坊。');
    }
    // 列表查询期间焦点可能切换，不能把上一项目误显示成当前项目。
    const latest = await orca.host.call('workspace.readContext', {});
    if (latest?.workspaceId !== context.workspaceId) throw new Error('当前项目已切换，请刷新后重试。');
    return workspace;
  }

  /** 单个 Orca 面板消息有大小限制，较大的预览按会话切片传输。 */
  function prepareResponse(data, workspaceHandle, limit = MAX_TRANSFER_SIZE) {
    const serialized = JSON.stringify(data);
    if (Buffer.byteLength(serialized, 'utf8') <= INLINE_LIMIT) return { workspaceHandle, data };
    if (serialized.length > limit) throw new Error('当前预览内容过大，请缩小预览范围。');
    const now = Date.now();
    for (const [id, transfer] of transfers) {
      if (transfer.expires <= now || transfer.workspaceHandle !== workspaceHandle) transfers.delete(id);
    }
    while (transfers.size >= MAX_TRANSFERS) transfers.delete(transfers.keys().next().value);
    const transferId = randomUUID();
    const count = Math.ceil(serialized.length / CHUNK_SIZE);
    transfers.set(transferId, { serialized, count, workspaceHandle, expires: now + TRANSFER_LIFETIME_MS });
    return { workspaceHandle, transferId, count, chunk: serialized.slice(0, CHUNK_SIZE) };
  }

  /** 校验面板所持句柄并重新核对 Orca 当前焦点。 */
  async function boundWorkspace(workspaceHandle) {
    const bound = selection;
    if (!bound || workspaceHandle !== bound.handle) throw new Error('请刷新当前项目后重试。');
    const workspace = await selectedWorkspace(bound.workspaceId);
    if (selection !== bound) throw new Error('当前项目已切换，请刷新后重试。');
    return { workspace, bound };
  }

  /** 只向面板返回当前项目快照，项目绝对目录留在 worker。 */
  async function readWorkshop(input = {}, context) {
    const bound = input?.workspaceHandle ? selection : null;
    if (input?.workspaceHandle && (!bound || input.workspaceHandle !== bound.handle)) throw new Error('请刷新当前项目后重试。');
    const workspace = await selectedWorkspace(bound?.workspaceId);
    runtime ??= await resolveRuntime();
    const snapshot = await runtime.callAppWorkshopTool('read_app_workshop', {
      projectPath: workspace.path,
      ...(input?.workItemPath && { workItemPath: input.workItemPath }),
    });
    inbox ??= runtime.createOrcaPanelInbox();
    const tickets = (await inbox.list(workspace.path)).filter((ticket) => ticket.workspaceIds.includes(workspace.id));
    const reviewEntries = workshopEntries(tickets, snapshot);
    const current = await orca.host.call('workspace.readContext', {});
    if (current?.workspaceId !== workspace.id || (bound && selection !== bound)) throw new Error('当前项目已切换，请刷新后重试。');
    context?.signal?.throwIfAborted();
    // Orca 的工作区 ID 可能包含路径，只向面板发放不可推断的临时句柄。
    if (selection?.workspaceId !== workspace.id) {
      stopWatching(selection);
      selection = { workspaceId: workspace.id, handle: randomUUID(), views: new Map() };
      transfers.clear();
    }
    const { project, stageStamp, ...visible } = snapshot;
    selection.dashboard = snapshot;
    // 各面板独立记录已读版本，先完成刷新的面板不能替其他面板消费通知。
    const selected = selection;
    const panel = context?.panel?.id;
    const view = { stageStamp, path: snapshot.selection === 'selected' ? snapshot.current?.path : undefined,
      overviewId: tickets.find(({ uri }) => uri === runtime.PROJECT_WORKSHOP_UI?.resourceUri)?.id };
    selected.views.set(panel, view);
    if (panel) {
      await observeWorkshop(selected, view);
      // 侧栏在首次订阅期间关闭时还没有句柄，无法主动发送关闭请求。
      if (context.signal?.aborted && selected.views.get(panel) === view) closeWorkshop({ workspaceHandle: selected.handle }, context);
      context.signal?.throwIfAborted();
    }
    if (selection !== selected) throw new Error('当前项目已切换，请刷新后重试。');
    const first = reviewEntries.find(({ openable }) => openable);
    return prepareResponse({ ...visible, project: { name: project.name }, reviewEntries,
      ...(first && first.id === tickets[0]?.id && { focusReviewId: first.id }) }, selection.handle);
  }

  /** 按页面当前阶段读取已有审阅和工件，服务端始终绑定已验证的项目路径。 */
  async function readWorkshopStage(input = {}) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('阶段预览参数无效。');
    const { workspace, bound } = await boundWorkspace(input.workspaceHandle);
    runtime ??= await resolveRuntime();
    const { stageId, workItemPath, visualStage, designHistoryPage, moduleOverview } = input;
    const data = await runtime.callAppWorkshopTool('read_app_workshop_stage', {
      projectPath: workspace.path, stageId,
      ...(workItemPath !== undefined && { workItemPath }),
      ...(visualStage !== undefined && { visualStage }),
      ...(designHistoryPage !== undefined && { designHistoryPage }),
      ...(moduleOverview !== undefined && { moduleOverview }),
    });
    const current = await orca.host.call('workspace.readContext', {});
    if (current?.workspaceId !== workspace.id || selection !== bound) throw new Error('当前项目已切换，请刷新后重试。');
    return prepareResponse(data, bound.handle);
  }

  /** 分片只能由最初的工作区读取，过期、跨项目或无效序号均拒绝。 */
  async function readPreviewChunk(input = {}) {
    const { bound } = await boundWorkspace(input?.workspaceHandle);
    const transfer = transfers.get(input.transferId);
    if (!transfer || transfer.workspaceHandle !== bound.handle || transfer.expires <= Date.now()) {
      transfers.delete(input.transferId);
      throw new Error('预览已过期，请重新选择阶段。');
    }
    if (!Number.isSafeInteger(input.index) || input.index < 1 || input.index >= transfer.count) throw new Error('预览分片序号无效。');
    const start = input.index * CHUNK_SIZE;
    return { chunk: transfer.serialized.slice(start, start + CHUNK_SIZE) };
  }

  /** 总览在当前工作区处理重置和平台材料，工作区路径由 worker 固定。 */
  async function editWorkshop(input, signal) {
    const { workspace, bound } = await boundWorkspace(input?.workspaceHandle);
    if (!WORKSHOP_EDITS.has(input.name) || !input.args || typeof input.args !== 'object' || Array.isArray(input.args)) {
      throw new Error('当前操作不属于工坊支持的编辑范围。');
    }
    runtime ??= await resolveRuntime();
    await boundWorkspace(bound.handle);
    const projectPath = workspace.path;
    if (input.name.endsWith('_workshop_tracking') && input.args.projectId !== bound.dashboard.current?.projectId) {
      throw new Error('当前跟踪记录不属于已选项目。');
    }
    bound.editor ??= { scope: runtime.workshopEditorScope(runtime.PROJECT_WORKSHOP_UI.resourceUri, { project: { path: projectPath } }) };
    bound.editor.snapshot = bound.dashboard;
    const { structuredContent } = await runtime.callScopedWorkshopEditor(async (name, args) => ({
      structuredContent: await runtime.callAppWorkshopTool(name, args, signal),
    }), input.name, { ...input.args, projectPath }, bound.editor);
    return prepareResponse(structuredContent, bound.handle);
  }

  /** 阶段目录暂时不可读时，其他送审和续期仍可继续。 */
  function readStamp(dashboard) {
    try { return runtime.readWorkshopStageStamp(dashboard); }
    catch { return undefined; }
  }

  /** 仅在偏离当前面板的已读版本时生成变化标记，绝不下发文件路径或摘要。 */
  function changedStage(bound, view) {
    if (typeof view.stageStamp !== 'string') return;
    const stamp = readStamp(bound.watch?.stages.get(view.path)?.scope ?? bound.dashboard);
    if (stamp === view.stageStamp) view.stageChange = undefined;
    else if (typeof stamp === 'string' && view.stageChange?.stamp !== stamp) {
      view.stageChange = { stamp, id: randomUUID() };
    }
    return view.stageChange?.id;
  }

  /** 切换项目、最后一个侧栏关闭或 worker 退出时，同时撤掉两类文件监听。 */
  function stopWatching(bound) {
    const watch = bound?.watch;
    if (!watch) return;
    bound.watch = undefined;
    for (const stage of watch.stages.values()) stage.stop();
    watch.stopInbox?.();
  }

  /** 同一工作区可同时查看不同工作项，最后一个使用者离开时再释放对应监听。 */
  function pruneStages(bound) {
    if (!bound.views.size) return stopWatching(bound);
    for (const [path, stage] of bound.watch.stages) {
      if ([...bound.views.values()].some((view) => view.path === path)) continue;
      bound.watch.stages.delete(path);
      stage.stop();
    }
  }

  /** 只发送不透明的工作区句柄，具体内容由面板通过原有鉴权入口读取。 */
  function notifyWorkshop(bound, watch) {
    if (bound.watch !== watch || watch.queued) return;
    watch.queued = true;
    queueMicrotask(() => {
      watch.queued = false;
      if (selection !== bound || bound.watch !== watch) return;
      for (const panel of bound.views.keys()) {
        try { orca.panels.post('workshop.changed', { workspaceHandle: bound.handle }, { panel }); }
        catch { /* 宿主正在关闭或限流，面板恢复可见时会补读。 */ }
      }
    });
  }

  /** 一个工作区共用收件监听，只有所选工作项变化时才重新订阅阶段文件。 */
  async function observeWorkshop(bound, view) {
    const watch = bound.watch ??= { stages: new Map() };
    pruneStages(bound);
    const path = view.path;
    let stage = watch.stages.get(path);
    if (!stage) {
      const { project, selection } = bound.dashboard;
      stage = { scope: { project, selection, current: { path } }, stamp: view.stageStamp };
      /** 文件监听可能连续报告同一次写入，真正变化时才唤醒侧栏。 */
      stage.check = () => {
        if (bound.watch !== watch || watch.stages.get(path) !== stage) return;
        const stamp = readStamp(stage.scope);
        if (typeof stamp !== 'string' || stamp === stage.stamp) return;
        stage.stamp = stamp;
        notifyWorkshop(bound, watch);
      };
      stage.stop = runtime.watchWorkshopStages(bound.dashboard, stage.check);
      watch.stages.set(path, stage);
    }
    // 收件目录初始化期间可能关闭面板，迟到的监听不得遗留在旧工作区。
    watch.ready ??= inbox.watch(() => notifyWorkshop(bound, watch)).then((stop) => {
      if (bound.watch !== watch) stop();
      else watch.stopInbox = stop;
    });
    try {
      await watch.ready;
      // 订阅就绪后补查一次，避免漏掉生成快照与安装监听之间发生的写入。
      stage.check();
    }
    catch (error) {
      if (bound.watch === watch) stopWatching(bound);
      throw error;
    }
  }

  /** 只允许请求所属面板撤销自己的订阅，旧页面不能关闭其他项目的监听。 */
  function closeWorkshop(input, context) {
    if (selection?.watch && input?.workspaceHandle === selection.handle && selection.views.delete(context.panel.id)) pruneStages(selection);
    return {};
  }

  /** 按本机工作区列出审阅，只把标题和不透明标识交给面板。 */
  async function readReviews(input, context) {
    const { workspace, bound } = await boundWorkspace(input?.workspaceHandle);
    runtime ??= await resolveRuntime();
    inbox ??= runtime.createOrcaPanelInbox();
    const tickets = (await inbox.list(workspace.path)).filter(({ workspaceIds, entry }) =>
      workspaceIds.includes(workspace.id) && (!entry || entry.projectId === bound.dashboard.current?.projectId));
    // 阶段重置后不再为旧轮次续期，也不让旧票据驱动侧栏重新定位。
    const reviews = tickets.filter(({ uri, entry }) => uri !== runtime.PROJECT_WORKSHOP_UI?.resourceUri
      && currentTicket(entry, bound.dashboard));
    const overview = tickets.find(({ uri }) => uri === runtime.PROJECT_WORKSHOP_UI?.resourceUri);
    if (reviews.some(({ id }) => id === input.activeReviewId)) {
      try { await inbox.renew(workspace.path, input.activeReviewId, workspace.id); }
      catch { /* 保留失联卡片的输入，下一次列表刷新展示失效状态。 */ }
    }
    await boundWorkspace(bound.handle);
    const view = bound.views.get(context?.panel?.id);
    if (!view) throw new Error('请刷新当前项目后重试。');
    const cards = reviews.map(({ id, title }) => ({ id, title }));
    // 总览仅触发原面板刷新，不生成可打开的审阅入口。
    if (overview && overview.id !== view.overviewId) cards.push({ id: overview.id, refreshOnly: true });
    const response = prepareResponse(cards, bound.handle);
    // 首次挂载、重连和恢复可见时也补查一次，覆盖尚未建立监听的间隙。
    const stageChange = changedStage(bound, view);
    if (stageChange) response.stageChange = stageChange;
    return response;
  }

  /** 重审沿用原项目已经绑定的聊天，只在发起写入前寻找仍在线的会话。 */
  async function recheckReview(input, workspace, bound) {
    const { workItemPath, reviewId, recheckKey } = input;
    const projectId = bound.dashboard.current?.projectId;
    if (typeof recheckKey !== 'string' || !/^[a-f0-9]{64}$/.test(recheckKey) || !/^project:[a-f0-9]{64}$/.test(reviewId)
      || !projectId || !bound.dashboard.workItems.some((item) => item.path === workItemPath && item.projectId === projectId)) {
      throw new Error('重新审阅身份无效，请刷新工坊。');
    }
    for (const source of await inbox.list(workspace.path)) {
      const overview = source.uri === runtime.PROJECT_WORKSHOP_UI.resourceUri;
      if (!source.workspaceIds.includes(workspace.id) || (!overview
        && (source.entry?.projectId !== projectId || source.entry.workItemPath !== workItemPath))) continue;
      try {
        const { snapshot } = await inbox.request(source, 'snapshot', {});
        if (!snapshot || (overview && snapshot.current?.projectId !== projectId)) continue;
      } catch { continue; }
      await boundWorkspace(bound.handle);
      // 超时也不能向第二个会话重复发起重审，原会话可能已写入新一轮。
      const result = await inbox.request(source, 'tools/call', { name: 'recheck_workshop_pending_review',
        arguments: { sourceId: source.id, workspaceId: workspace.id, workItemPath, reviewId, recheckKey } });
      const id = result.structuredContent?.reviewId;
      const ticket = id && await inbox.get(workspace.path, id);
      const fresh = await runtime.callAppWorkshopTool('read_app_workshop', { projectPath: workspace.path, workItemPath });
      if (!ticket?.workspaceIds.includes(workspace.id) || ticket.sessionId !== source.sessionId
        || ticket.entry?.projectId !== projectId || ticket.entry.workItemPath !== workItemPath
        || !currentTicket(ticket.entry, fresh) || !ticket.entry.openable) throw new Error('重新审阅已变化，请刷新工坊。');
      await boundWorkspace(bound.handle);
      // 回到前一阶段会改变审阅轮次，下一次读卡按新轮次核验。
      bound.dashboard = fresh;
      return prepareResponse({ reviewId: ticket.id }, bound.handle);
    }
    throw new Error('当前项目没有可用的审阅会话，请从原 Orca 聊天刷新工坊后重试。');
  }

  /** 总览入口按当前待审轮次查找原对话票据，禁止凭标题或客户端数据改绑会话。 */
  async function resolvePendingReview(input) {
    const { workspace, bound } = await boundWorkspace(input?.workspaceHandle);
    if (typeof input.workItemPath !== 'string' || typeof input.reviewId !== 'string') throw new Error('审阅身份无效。');
    runtime ??= await resolveRuntime();
    inbox ??= runtime.createOrcaPanelInbox();
    if (Object.hasOwn(input, 'recheckKey')) return recheckReview(input, workspace, bound);
    // 全阶段导航使用不透明票据。模块历史记录仍按原稿件版本寻找所属对话。
    if (/^[a-f0-9]{64}$/.test(input.reviewId)) {
      const ticket = await inbox.get(workspace.path, input.reviewId);
      if (ticket?.entry && ticket.workspaceIds.includes(workspace.id)) {
        const fresh = await runtime.callAppWorkshopTool('read_app_workshop', { projectPath: workspace.path,
          ...(bound.dashboard.current?.path && { workItemPath: bound.dashboard.current.path }) });
        const tickets = (await inbox.list(workspace.path)).filter((item) => item.workspaceIds.includes(workspace.id));
        const entry = workshopEntries(tickets, fresh).find((item) => item.id === ticket.id);
        if (!entry?.openable || entry.workItemPath !== input.workItemPath) throw new Error('此审阅已变化，请刷新工坊。');
        await boundWorkspace(bound.handle);
        return prepareResponse({ reviewId: ticket.id }, bound.handle);
      }
    }
    const dashboard = await runtime.callAppWorkshopTool('read_app_workshop', { projectPath: workspace.path, workItemPath: input.workItemPath });
    const target = await runtime.pendingReviewSnapshot({ scope: { view: 'project-workshop.html', projectPath: workspace.path },
      snapshot: { current: dashboard.current } }, { projectPath: workspace.path, workItemPath: input.workItemPath, reviewId: input.reviewId });
    const tickets = (await inbox.list(workspace.path)).filter((item) => item.workspaceIds.includes(workspace.id) && item.uri === target.uri);
    for (const ticket of tickets) {
      try {
        const { snapshot } = await inbox.request(ticket, 'snapshot', {});
        if (samePendingReview(target.snapshot, snapshot)) {
          await boundWorkspace(bound.handle);
          return prepareResponse({ reviewId: ticket.id }, bound.handle);
        }
      } catch { /* 失联或失效的旧卡不能承接当前审阅。 */ }
    }
    throw new Error('当前待审卡尚未绑定此工作区，请在原聊天重新发起该审阅。');
  }

  /** 只允许真实的工作区选择访问原聊天登记的审阅。 */
  async function boundReview(input) {
    const { workspace, bound } = await boundWorkspace(input?.workspaceHandle);
    runtime ??= await resolveRuntime();
    inbox ??= runtime.createOrcaPanelInbox();
    const review = await inbox.get(workspace.path, input.reviewId);
    if (!review?.workspaceIds.includes(workspace.id) || !currentTicket(review.entry, bound.dashboard)) {
      throw new Error('此审阅已失效，请在原聊天重新发起。');
    }
    // 用户主动打开或操作子卡时续期，空闲侧栏无需定时访问收件目录。
    await inbox.renew(workspace.path, input.reviewId, workspace.id);
    await boundWorkspace(bound.handle);
    return { review, bound };
  }

  /** 只加载插件自带的卡片资源，审阅数据通过协议单独传入。 */
  async function readReview(input) {
    const { review, bound } = await boundReview(input);
    const html = (await runtime.readAppWorkshopResource(review.uri, { orcaNative: true })).contents?.[0]?.text;
    if (typeof html !== 'string') throw new Error('工坊审阅页面不可用。');
    await boundWorkspace(bound.handle);
    return prepareResponse({ html }, bound.handle, MAX_REVIEW_TRANSFER_SIZE);
  }

  /** 控制器按原卡范围执行操作，确认回传仍绑定发起审阅的 Orca 对话。 */
  async function callReview(input) {
    const { review, bound } = await boundReview(input);
    if (input.method === 'tools/call' && input.params?.name === 'recheck_workshop_pending_review') {
      throw new Error('请从项目总览发起重新审阅。');
    }
    const result = await inbox.request(review, input.method, input.params);
    const value = result?.structuredContent;
    if (review.entry && !result.isError && input.method === 'tools/call' && input.params?.name?.startsWith('submit_')
      && value && !value.feedbackOnly) {
      // 导航索引损坏时仍应返回原提交回执，不能引导用户重复提交。
      await inbox.markReviewed(review, value.finalizedAt ? 'APPROVED' : value.decision).catch(() => {});
    }
    await boundWorkspace(bound.handle);
    return prepareResponse(result, bound.handle, MAX_REVIEW_TRANSFER_SIZE);
  }

  /** 停止 worker 后丢弃旧工作区的句柄、重置授权和预览分片。 */
  function close() {
    stopWatching(selection);
    selection = undefined;
    transfers.clear();
  }

  return { readWorkshop, closeWorkshop, readWorkshopStage, readPreviewChunk, editWorkshop, readReviews, resolvePendingReview, readReview, callReview, close };
}

let activeWorkshop;

/** 向原生面板注册请求入口，由 Orca 按需启动 worker。 */
export default function activate(orca) {
  activeWorkshop = createWorkshopPanel(orca);
  orca.panels.handle('read-workshop', (input, context) => activeWorkshop.readWorkshop(input, context));
  orca.panels.handle('close-workshop', (input, context) => activeWorkshop.closeWorkshop(input, context));
  orca.panels.handle('read-workshop-stage', (input) => activeWorkshop.readWorkshopStage(input));
  orca.panels.handle('read-preview-chunk', (input) => activeWorkshop.readPreviewChunk(input));
  orca.panels.handle('edit-workshop', (input, context) => activeWorkshop.editWorkshop(input, context?.signal));
  orca.panels.handle('list-reviews', (input, context) => activeWorkshop.readReviews(input, context));
  orca.panels.handle('resolve-pending-review', (input) => activeWorkshop.resolvePendingReview(input));
  orca.panels.handle('read-review', (input) => activeWorkshop.readReview(input));
  orca.panels.handle('review-rpc', (input) => activeWorkshop.callReview(input));
}

/** Orca 停止插件时关闭对应监听器，避免遗留无法使用的编辑器会话。 */
export async function deactivate() {
  await activeWorkshop?.close();
  activeWorkshop = undefined;
}
