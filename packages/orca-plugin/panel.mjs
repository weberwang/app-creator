const elements = Object.fromEntries(['project', 'overview', 'retry', 'panel-message', 'review-list', 'review-layout', 'workshop-layout', 'workshop-template']
  .map((id) => [id, document.getElementById(id)]));
const host = window.orca;
const message = elements['panel-message'];
// 阶段预览可能读取设计稿和磁盘证据，给大型项目留出比宿主默认值更长的读取时间。
const stagePreviewRequest = { timeoutMs: 90_000 };
let activeWorkspace;
let refreshVersion = 0;
let reviewVersion = 0;
let reviewView;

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
  return { workspaceHandle, data: JSON.parse(parts.join('')) };
}

/** 共享总览通过 worker 读取项目，重置预览和确认复用同一工作区授权。 */
async function readWorkshopTool(workspace, name, { projectPath: _projectPath, ...args }) {
  const input = { ...args, workspaceHandle: workspace.handle };
  if (name === 'read_app_workshop') {
    // Orca 回收闲置 worker 后旧句柄会失效，手动刷新先重新取得当前工作区。
    const current = await readPreview('read-workshop', {}, () => activeWorkspace === workspace);
    if (current.workspaceHandle !== workspace.handle) {
      renderWorkspace(current);
      throw new Error('已重新连接当前项目。');
    }
    if (!args.workItemPath) return current.data;
    return (await readPreview('read-workshop', input, () => activeWorkspace === workspace)).data;
  }
  if (name === 'open_workshop_pending_review') {
    // 票据解析期间用户可能切换阶段或打开其他卡，迟到的结果不能替换当前视图。
    const opening = ++reviewVersion;
    const preview = workspace.previewVersion;
    const { data } = await readPreview('resolve-pending-review', input,
      () => activeWorkspace === workspace && reviewVersion === opening && workspace.previewVersion === preview, stagePreviewRequest);
    const opened = await openReview(workspace, data.reviewId);
    if (!opened) throw new Error('审阅卡未能打开，请在原聊天重新发起。');
    return { opened: true };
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

/** 关闭当前审阅并失效其未完成的加载和回执。 */
function showOverview() {
  reviewVersion += 1;
  reviewView?.close();
  reviewView = undefined;
  elements['review-layout'].replaceChildren();
  elements['review-layout'].hidden = true;
  elements['workshop-layout'].hidden = false;
  elements['review-list'].value = '';
  elements.overview.hidden = true;
  message.textContent = '';
}

/** 从 worker 取可信的已打包视图，给卡片提供绑定原会话的受限工具协议。 */
async function openReview(workspace, reviewId) {
  showOverview();
  if (!reviewId || !workspace || workspace !== activeWorkspace) return;
  const version = reviewVersion;
  const current = () => workspace === activeWorkspace && version === reviewVersion;
  const input = { workspaceHandle: workspace.handle, reviewId };
  elements['review-list'].value = reviewId;
  if (elements['review-list'].value !== reviewId) {
    // 刚送审的票据可能尚未进入下一次列表刷新。
    const option = document.createElement('option');
    option.value = reviewId;
    option.textContent = '当前审阅';
    elements['review-list'].append(option);
    elements['review-list'].value = reviewId;
    elements['review-list'].hidden = false;
  }
  elements['workshop-layout'].hidden = true;
  elements['review-layout'].hidden = false;
  elements.overview.hidden = false;
  message.textContent = '正在打开审阅…';
  try {
    const { data: { html } } = await readPreview('read-review', input, current, stagePreviewRequest, 96);
    const view = await mountOrcaReview(elements['review-layout'], html, async (method, params) => {
      if (!current()) throw new Error('当前审阅已切换。');
      return (await readPreview('review-rpc', { ...input, method, params }, current, stagePreviewRequest, 96)).data;
    });
    if (!current()) { view.close(); return; }
    reviewView = view;
    message.textContent = '';
    return true;
  } catch (error) {
    if (current()) message.textContent = error.message || '无法打开工坊审阅。';
    return false;
  }
}

/** 只在当前工作区查询收件列表，新送审可以唤起已有侧栏。 */
async function refreshReviews(workspace = activeWorkspace) {
  if (!workspace || workspace.readingReviews) return;
  workspace.readingReviews = true;
  try {
    const activeReviewId = elements['review-list'].value;
    const { data: cards } = await readPreview('list-reviews', { workspaceHandle: workspace.handle,
      ...(activeReviewId && { activeReviewId }) }, () => workspace === activeWorkspace);
    const signature = JSON.stringify(cards);
    if (workspace.cards === signature) return;
    workspace.cards = signature;
    const list = elements['review-list'];
    const previous = list.value;
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = '选择审阅';
    const options = cards.map(({ id, title }) => {
      const option = document.createElement('option');
      option.value = id;
      option.textContent = title;
      return option;
    });
    list.replaceChildren(placeholder, ...options);
    list.hidden = cards.length === 0;
    if (cards.some(({ id }) => id === previous)) list.value = previous;
    else if (previous) {
      // 票据失效不应销毁尚未提交的输入，用户仍可复制草稿后重新送审。
      const expired = document.createElement('option');
      expired.value = previous;
      expired.textContent = '当前审阅已失效';
      list.append(expired);
      list.hidden = false;
      list.value = previous;
      message.textContent = '审阅连接已失效，当前内容仍保留。请复制未提交的意见，再从原聊天重新发起审阅。';
    }
    const next = cards.find(({ id }) => !workspace.seenReviews.has(id));
    workspace.seenReviews = new Set(cards.map(({ id }) => id));
    // 保留正在编辑的卡片，新审阅加入选择框，由用户决定何时切换。
    if (next && !list.value) void openReview(workspace, next.id);
  } catch (error) {
    // 旧工作区和闲置 worker 的句柄会失效，刷新项目时重新获取。
    if (workspace === activeWorkspace && error.message?.includes('刷新当前项目')) void loadWorkspace();
  } finally {
    workspace.readingReviews = false;
  }
}

/** 每个工作区句柄只挂载一次共享预览，切换时替换旧节点和事件处理。 */
function renderWorkspace({ workspaceHandle, data }) {
  if (activeWorkspace?.handle === workspaceHandle) return;
  const workspace = { handle: workspaceHandle, previewVersion: 0, historyVersion: 0, seenReviews: new Set() };
  showOverview();
  elements['review-list'].hidden = true;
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

/** 工作区变动后只采纳最新快照，旧请求不能把面板切回之前的项目。 */
async function loadWorkspace() {
  const version = ++refreshVersion;
  if (!activeWorkspace) message.textContent = '正在读取当前项目…';
  try {
    const response = await readPreview('read-workshop', {}, () => version === refreshVersion);
    if (version === refreshVersion) {
      renderWorkspace(response);
      void refreshReviews();
    }
  } catch (error) {
    if (version !== refreshVersion) return;
    activeWorkspace = undefined;
    showOverview();
    elements.project.textContent = '';
    elements['workshop-layout'].replaceChildren();
    elements['review-list'].hidden = true;
    elements.retry.hidden = false;
    message.textContent = error.message || '无法读取当前项目。';
  }
}

/** 绑定原生面板动作，宿主桥接不可用时保留可见错误。 */
function mount() {
  if (!host?.plugin?.request) {
    message.textContent = 'Orca 面板接口尚未连接，请重新打开工坊面板。';
    return;
  }
  elements.retry.addEventListener('click', () => { void loadWorkspace(); });
  elements.overview.addEventListener('click', showOverview);
  elements['review-list'].addEventListener('change', () => { void openReview(activeWorkspace, elements['review-list'].value); });
  host.on('workspace.changed', () => { void loadWorkspace(); });
  const poll = window.setInterval?.(() => { if (!document.hidden) void refreshReviews(); }, 2500);
  window.addEventListener?.('beforeunload', () => { window.clearInterval?.(poll); showOverview(); }, { once: true });
  void loadWorkspace();
}

mount();
