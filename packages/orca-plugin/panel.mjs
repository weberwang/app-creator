const elements = Object.fromEntries(['project', 'overview', 'retry', 'panel-message', 'review-layout', 'workshop-layout', 'workshop-template']
  .map((id) => [id, document.getElementById(id)]));
const host = window.orca;
const message = elements['panel-message'];
// 阶段预览可能读取设计稿和磁盘证据，给大型项目留出比宿主默认值更长的读取时间。
const stagePreviewRequest = { timeoutMs: 90_000 };
let activeWorkspace;
let refreshVersion = 0;
let reviewVersion = 0;
let reviewView;
let activeReviewId = '';
let callsInFlight = 0;
let delivered = false;
const drafts = new Map();
const navigation = window.workshopReviewShell?.navigation(elements.overview, resetDraft);

/** 通过共享工坊的阶段切换钩子关闭对应内容，提交回执返回前不销毁原页面。 */
window.mountWorkshopInlineReview = function mountWorkshopInlineReview({ onClose } = {}) {
  const workspace = activeWorkspace;
  if (workspace && onClose) workspace.onClose = onClose;
  return {
    leave: leaveReview,
    get active() { return Boolean(activeReviewId); },
    /** 返回目标从当前阶段选择推导，永远不接受卡片传来的外部地址。 */
    prepare(route) { if (workspace === activeWorkspace) workspace.route = route; },
    /** 只保留仍可从本项目进入的待审票据。 */
    prune(entries) {
      if (workspace !== activeWorkspace) return;
      const valid = new Set(entries.filter((row) => row.openable && row.decision === 'PENDING').map((row) => row.id));
      for (const id of drafts.keys()) if (!valid.has(id)) discardDraft(id);
    },
  };
};

/** 关闭详情时保留阶段导航，阻止用户在写入期间切换到其他稿件。 */
function leaveReview() {
  if (callsInFlight > 0) {
    message.textContent = '正在保存审阅，请等待提交完成。';
    return false;
  }
  if (activeReviewId) {
    const workspace = activeWorkspace;
    showOverview(true);
    // 导航切换只读阶段详情。若同一操作已主动读取总览，取消这次补刷。
    if (workspace.deferred) Promise.resolve().then(() => {
      if (activeWorkspace !== workspace || activeReviewId || !workspace.deferred) return;
      workspace.deferred = false;
      window.refreshWorkshopEditorPreview?.(undefined, true);
    });
  }
  return true;
}

/** 按 Orca 单次回执限额重组工坊预览，并停止读取已经过期的分片。 */
async function readPreview(method, input, isCurrent, options, limit = 32) {
  const response = await host.plugin.request(method, input, options);
  if (!isCurrent()) throw new Error('当前预览已切换。');
  if (Object.hasOwn(response, 'data')) return response;
  const { workspaceHandle, transferId, count, chunk } = response;
  if (typeof transferId !== 'string' || typeof chunk !== 'string' || !Number.isSafeInteger(count) || count < 1 || count > limit) {
    throw new Error('工坊预览数据不完整，请刷新后重试。');
  }
  const parts = [chunk];
  for (let index = 1; index < count; index += 1) {
    const result = await host.plugin.request('read-preview-chunk', { workspaceHandle, transferId, index });
    if (!isCurrent()) throw new Error('当前预览已切换。');
    if (typeof result.chunk !== 'string') throw new Error('工坊预览数据不完整，请刷新后重试。');
    parts.push(result.chunk);
  }
  return { workspaceHandle, data: JSON.parse(parts.join('')), stageChange: response.stageChange };
}

/** 共享总览通过 worker 读取项目，重置预览和确认复用同一工作区授权。 */
async function readWorkshopTool(workspace, name, { projectPath: _projectPath, ...args }) {
  const input = { ...args, workspaceHandle: workspace.handle };
  if (name === 'read_app_workshop') {
    workspace.deferred = false;
    // Orca 回收闲置 worker 后旧句柄会失效，手动刷新先重新取得当前工作区。
    const current = await readPreview('read-workshop', {}, () => activeWorkspace === workspace);
    if (current.workspaceHandle !== workspace.handle) {
      renderWorkspace(current);
      queueReviewRead();
      throw new Error('已重新连接当前项目。');
    }
    if (!args.workItemPath) return current.data;
    return (await readPreview('read-workshop', input, () => activeWorkspace === workspace)).data;
  }
  if (name === 'open_workshop_pending_review') {
    // 票据解析期间用户可能切换阶段或打开其他卡，迟到的结果不能替换当前视图。
    const opening = ++reviewVersion;
    const preview = workspace.previewVersion;
    // 重审会在本次请求内发布新票据，通知不能抢先把它当成另一张新卡。
    if (args.recheckKey) workspace.rechecking = opening;
    try {
      const { data } = await readPreview('resolve-pending-review', input,
        () => activeWorkspace === workspace && reviewVersion === opening && workspace.previewVersion === preview, stagePreviewRequest);
      const opened = await openReview(workspace, data.reviewId);
      if (!opened) throw new Error('审阅卡未能打开，请在原聊天重新发起。');
      if (args.recheckKey) workspace.seenReviews.add(data.reviewId);
      return { opened: true };
    } finally {
      if (workspace.rechecking === opening) {
        workspace.rechecking = undefined;
        if (workspace.pendingRead) queueReviewRead(workspace);
      }
    }
  }
  if (name !== 'read_app_workshop_stage') {
    const edit = { workspaceHandle: workspace.handle, name, args };
    return (await readPreview('edit-workshop', edit, () => activeWorkspace === workspace, stagePreviewRequest)).data;
  }
  // 阶段预览与历史设计稿可以同时加载，切换阶段才会打断原阶段的历史查询。
  const history = args.designHistoryPage !== undefined;
  if (!history) workspace.historyVersion += 1;
  const sequence = history ? 'historyVersion' : 'previewVersion';
  const version = ++workspace[sequence];
  return (await readPreview('read-workshop-stage', input,
    () => activeWorkspace === workspace && workspace[sequence] === version, stagePreviewRequest)).data;
}

/** 仅同一张未提交票据的输入可以保留在内存；已失效、完成或换工作区都要释放。 */
function discardDraft(id) {
  drafts.get(id)?.view.close();
  drafts.delete(id);
}

/** 身份仅在侧栏内用于核对，不写入 DOM、浏览器缓存或日志。 */
function draftIdentity(snapshot) {
  if (!window.workshopReviewShell?.editable(snapshot)) return;
  if (!snapshot.token && !snapshot.editorSession) return;
  return JSON.stringify([snapshot.projectPath, snapshot.workItemPath, snapshot.editorSession, snapshot.token,
    snapshot.reviewVersion, snapshot.planSha256, snapshot.stage, snapshot.kind, snapshot.reviewKind,
    snapshot.sourceLabel, snapshot.modelRevision, snapshot.exportRevision, snapshot.gdd]);
}

/** 关闭详情时解除通信绑定。主动返回可保留原视图，确认后的重新送审绝不继承旧输入。 */
function showOverview(retain = false) {
  reviewVersion += 1;
  if (retain && !delivered && reviewView?.dirty && !reviewView.submitted && reviewView.identity && reviewView.view?.suspend) {
    reviewView.view.suspend();
    drafts.set(activeReviewId, reviewView);
    if (drafts.size > 3) discardDraft(drafts.keys().next().value);
  } else reviewView?.view?.close();
  delivered = false;
  reviewView = undefined;
  navigation?.hide();
  elements['review-layout'].hidden = true;
  elements['workshop-layout'].hidden = false;
  activeReviewId = '';
  callsInFlight = 0;
  const preview = document.getElementById('workshop-preview');
  if (preview) preview.hidden = false;
  elements.overview.hidden = true;
  message.textContent = '';
}

/** 仅在用户明确清空本地草稿时重建视图，不调用决定或阶段重置工具。 */
async function resetDraft() {
  const current = reviewView;
  if (!current?.dirty || current.wrote || callsInFlight || !activeReviewId || !activeWorkspace) {
    throw new Error('当前卡片已更新，请返回阶段详情核对。');
  }
  await openReview(activeWorkspace, activeReviewId, current.context, current.html);
}

/** 转发绑定本次挂载的请求，隐藏卡、切换前的回执和卸载后的消息都不得作用于当前工作区。 */
async function reviewRequest(session, method, params) {
  const { workspace, reviewId, version } = session;
  /** 严格按本次激活的版本结算，旧卡迟到的分片不可拼入新内容。 */
  const current = () => reviewView === session && workspace === activeWorkspace && version === reviewVersion;
  if (!current()) throw new Error('当前审阅已切换。');
  callsInFlight += 1;
  navigation?.setBusy(true);
  if (method === 'ui/message' || (method === 'tools/call' && !window.workshopReviewShell?.readOnly(params?.name))) {
    session.wrote = true;
    navigation?.draft(false);
  }
  try {
    const { data } = await readPreview('review-rpc', { workspaceHandle: workspace.handle, reviewId, method, params },
      current, stagePreviewRequest, 96);
    if (method === 'snapshot') session.identity = draftIdentity(data?.snapshot);
    if (method === 'ui/message') delivered = !data?.isError && !data?.error;
    const content = data?.structuredContent;
    if (!data?.isError && (content?.finalizedAt || ['APPROVED', 'REJECTED'].includes(content?.decision))) {
      session.submitted = true;
    }
    return data;
  } finally {
    if (current()) {
      callsInFlight -= 1;
      navigation?.setBusy(callsInFlight > 0);
      flushDeliveredReview(workspace);
    }
  }
}

/** 从 worker 取可信的已打包视图，重进同卡时先向原会话核对当前稿件。 */
async function openReview(workspace, reviewId, context = workspace?.route, resetHtml) {
  if (!reviewId || !workspace || workspace !== activeWorkspace || callsInFlight) return;
  showOverview();
  const version = reviewVersion;
  /** 离开等候中的稿件后，任何成功或失败响应都不再更新新卡。 */
  const current = () => workspace === activeWorkspace && version === reviewVersion;
  const input = { workspaceHandle: workspace.handle, reviewId };
  activeReviewId = reviewId;
  document.getElementById('workshop-preview').hidden = true;
  elements['review-layout'].hidden = false;
  elements.overview.hidden = false;
  navigation?.show(context);
  message.textContent = '正在打开审阅…';
  try {
    const draft = drafts.get(reviewId);
    if (draft && !resetHtml) {
      const { data } = await readPreview('review-rpc', { ...input, method: 'snapshot', params: {} }, current, stagePreviewRequest, 96);
      if (!current()) return;
      if (draft.identity === draftIdentity(data?.snapshot) && drafts.get(reviewId) === draft) {
        drafts.delete(reviewId);
        reviewView = Object.assign(draft, { version, context });
        draft.view.resume();
        navigation?.draft(!draft.wrote);
        message.textContent = '';
        return true;
      }
      discardDraft(reviewId);
    }
    const html = resetHtml ?? (await readPreview('read-review', input, current, stagePreviewRequest, 96)).data.html;
    if (!current()) return;
    const session = { workspace, reviewId, version, context, html };
    reviewView = session;
    const view = await mountOrcaReview(elements['review-layout'], html, (method, params) => reviewRequest(session, method, params));
    if (!current()) { view.close(); return; }
    session.view = view;
    message.textContent = '';
    return true;
  } catch (error) {
    if (current()) message.textContent = error.message || '无法打开工坊审阅。';
    return false;
  }
}

/** 交接与新稿通知乱序到达时，等最后一个调用结算再切换，保留明确指定的新稿入口。 */
function flushDeliveredReview(workspace) {
  if (!delivered || !workspace.deferred || callsInFlight || document.hidden || workspace !== activeWorkspace) return;
  const next = workspace.deferred;
  workspace.deferred = false;
  showOverview();
  if (next.id) window.refreshWorkshopEditorPreview?.(next.id);
  else window.refreshWorkshopEditorPreview?.(undefined, true);
}

/** 同一批通知只读取一次。读取或重审期间的新事件在当前操作结束后合并补读。 */
function queueReviewRead(workspace = activeWorkspace) {
  if (!workspace || workspace !== activeWorkspace) return;
  workspace.pendingRead = true;
  if (document.hidden || workspace.scheduled || workspace.readingReviews || workspace.rechecking) return;
  workspace.scheduled = true;
  Promise.resolve().then(() => {
    workspace.scheduled = false;
    if (workspace === activeWorkspace && !document.hidden && !workspace.rechecking) void refreshReviews(workspace);
  });
}

/** 只在当前工作区查询收件列表，新送审可以唤起已有侧栏。 */
async function refreshReviews(workspace) {
  workspace.pendingRead = false;
  workspace.readingReviews = true;
  const version = reviewVersion;
  try {
    const { data: cards, stageChange } = await readPreview('list-reviews', { workspaceHandle: workspace.handle,
      ...(activeReviewId && { activeReviewId }) }, () => workspace === activeWorkspace);
    if (document.hidden) return;
    if (version !== reviewVersion) {
      workspace.pendingRead = true;
      return;
    }
    const signature = JSON.stringify(cards);
    const stageChanged = stageChange && stageChange !== workspace.stageChange;
    if (workspace.cards === signature && !stageChanged) return;
    if (stageChanged) workspace.stageChange = stageChange;
    workspace.cards = signature;
    const next = cards.find(({ id }) => !workspace.seenReviews.has(id));
    workspace.seenReviews = new Set(cards.map(({ id }) => id));
    for (const id of drafts.keys()) if (!workspace.seenReviews.has(id)) discardDraft(id);
    if (activeReviewId) {
      // 尚未交接时保留输入，纯阶段通知不能覆盖新稿定位。
      if (next && !next.refreshOnly) workspace.deferred = { id: next.id };
      else if (next || stageChanged) workspace.deferred ||= true;
      flushDeliveredReview(workspace);
      if (!activeReviewId) return;
      if (!workspace.seenReviews.has(activeReviewId)) {
        message.textContent = '审阅连接已失效，当前内容仍保留。请复制未提交的意见，再从原聊天重新发起审阅。';
      } else if (next && !next.refreshOnly) message.textContent = '收到新的审阅，关闭当前审阅后即可查看。';
      else if (next || stageChanged) message.textContent = '工坊有更新，返回后刷新。';
    } else if (next) {
      window.refreshWorkshopEditorPreview?.(next.refreshOnly ? undefined : next.id);
    } else if (stageChanged) {
      // 新送审优先定位；只有阶段变化时交由总览避开录入、重置和手动刷新。
      window.refreshWorkshopEditorPreview?.(undefined, true);
    }
  } catch (error) {
    // 旧工作区和闲置 worker 的句柄会失效，刷新项目时重新获取。
    if (workspace === activeWorkspace && error.message?.includes('刷新当前项目')) {
      // 恢复连接也需遵守编辑保护，避免窗口重新聚焦时销毁尚未提交的子卡。
      if (activeReviewId) workspace.deferred ||= true;
      else window.refreshWorkshopEditorPreview?.(undefined, true);
    }
  } finally {
    workspace.readingReviews = false;
    if (workspace.pendingRead) queueReviewRead(workspace);
  }
}

/** 每个工作区句柄只挂载一次共享预览，切换时替换旧节点和事件处理。 */
function renderWorkspace({ workspaceHandle, data }) {
  if (activeWorkspace?.handle === workspaceHandle) return;
  const workspace = { handle: workspaceHandle, previewVersion: 0, historyVersion: 0, seenReviews: new Set((data.reviewEntries || []).map(({ id }) => id)) };
  showOverview();
  for (const id of drafts.keys()) discardDraft(id);
  elements['workshop-layout'].replaceChildren(elements['workshop-template'].content.cloneNode(true));
  activeWorkspace = workspace;
  mountProjectWorkshop({
    callTool: (name, args) => readWorkshopTool(workspace, name, args),
    projectPath: '',
    snapshot: data,
  });
  elements.project.textContent = data.project.name;
  elements.retry.hidden = true;
  message.textContent = '';
}

/** 解除本面板订阅，迟到的通知和分片不能再写入已关闭的视图。 */
function disconnectWorkspace() {
  const workspace = activeWorkspace;
  activeWorkspace = undefined;
  for (const id of drafts.keys()) discardDraft(id);
  if (workspace) void host.plugin.request('close-workshop', { workspaceHandle: workspace.handle }).catch(() => {});
  showOverview();
}

/** 工作区变动后只采纳最新快照，旧请求不能把面板切回之前的项目。 */
async function loadWorkspace() {
  const version = ++refreshVersion;
  if (!activeWorkspace) message.textContent = '正在读取当前项目…';
  try {
    const response = await readPreview('read-workshop', {}, () => version === refreshVersion);
    if (version === refreshVersion) {
      renderWorkspace(response);
      queueReviewRead();
    }
  } catch (error) {
    if (version !== refreshVersion) return;
    disconnectWorkspace();
    elements.project.textContent = '';
    elements['workshop-layout'].replaceChildren();
    elements.retry.hidden = false;
    message.textContent = error.message || '无法读取当前项目。';
  }
}

/** 绑定原生面板动作，宿主桥接不可用时保留可见错误。 */
function mount() {
  if (!host?.plugin?.request || !host.plugin.on) {
    message.textContent = 'Orca 面板接口尚未连接，请重新打开工坊面板。';
    return;
  }
  elements.retry.addEventListener('click', () => { void loadWorkspace(); });
  // 已交接的可编辑实体卡再次录入时，保护新一轮草稿。
  for (const event of ['pointerdown', 'keydown', 'input', 'drop']) {
    elements['review-layout'].addEventListener(event, () => {
      delivered = false;
      if (!reviewView || reviewView.submitted) return;
      reviewView.dirty = true;
      navigation?.draft(!reviewView.wrote && Boolean(reviewView.identity));
    }, true);
  }
  elements.overview.addEventListener('click', () => {
    const origin = reviewView?.context?.origin;
    if (leaveReview()) {
      if (activeWorkspace) activeWorkspace.deferred = false;
      if (activeWorkspace?.onClose) void activeWorkspace.onClose(origin);
      else window.refreshWorkshopEditorPreview?.();
    }
  });
  // 先订阅再读取首屏，期间错过的消息由挂载后的首次列表请求补齐。
  const changes = host.plugin.on('workshop.changed', (event) => {
    if (activeWorkspace && event?.workspaceHandle === activeWorkspace.handle) queueReviewRead();
  });
  const workspaces = host.on('workspace.changed', () => { void loadWorkspace(); });
  /** 隐藏时跳过通知，恢复可见或切回宿主时只补读一次。 */
  function resume() {
    if (activeWorkspace) flushDeliveredReview(activeWorkspace);
    if (!document.hidden && (!activeWorkspace?.readingReviews || activeWorkspace.pendingRead)) queueReviewRead();
  }
  document.addEventListener?.('visibilitychange', resume);
  window.addEventListener?.('focus', resume);
  window.addEventListener?.('beforeunload', () => {
    refreshVersion += 1;
    changes.dispose();
    workspaces.dispose();
    document.removeEventListener('visibilitychange', resume);
    window.removeEventListener('focus', resume);
    disconnectWorkspace();
  }, { once: true });
  void loadWorkspace();
}

mount();
