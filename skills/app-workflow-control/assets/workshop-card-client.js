(() => {
  'use strict';

  const attachments = new Map();
  // 独立意见按节点而非标签归属，节点销毁后附件可一并释放，整卡交接也无法枚举它们。
  const isolatedAttachments = new WeakMap();
  const attachmentField = 'textarea[data-workshop-attachments], input[type="text"][data-workshop-attachments]';
  const mounted = new WeakSet();
  const fieldRenderers = new WeakMap();
  const activeRenderers = new Set();
  const acknowledged = new Set();
  const acknowledging = new Map();
  // 原宿主超时后保留短期关联，不向子卡、聊天或持久存储暴露发送凭据。
  const lateDeliveries = new Map();
  let continuation;
  let continuationRequest;
  let pendingDelivery = false;
  let uncertainReview;
  let editorId;
  let localHost = false;
  let parentDelivery = false;
  let sending = false;
  let readingStatus = false;
  let disconnected = false;
  let active = false;
  let notice;
  let recovery;

  /** 断线只暂停自动读取。恢复连接本身不应重发上一次操作。 */
  function setDisconnected(value) {
    disconnected = value;
    window.workshopReviewGuide?.connection?.(value);
  }

  /** 工具失败和宿主 RPC 失败都可能表明原通道已经关闭。 */
  function checkTransport(error) {
    if (/transport (?:is )?closed/iu.test(error?.message || error)) setDisconnected(true);
  }

  /** 在各视图接收消息前还原 Codex 保存的单层工具响应，仍由原视图校验业务字段。 */
  function restoreHistoryResult(event) {
    const message = event.data;
    if (event.source !== window.parent || message?.jsonrpc !== '2.0' || message.method !== 'ui/notifications/tool-result') return;
    const result = message.params;
    if (!result || result.structuredContent !== undefined || !Array.isArray(result.content)) return;
    const firstText = result.content.find((item) => item?.type === 'text')?.text;
    if (typeof firstText !== 'string') return;
    const serialized = firstText.trimStart().startsWith('{');
    if (!serialized && firstText.length <= 240) return;
    if (!result.isError && serialized && result.content.length === 1) {
      try {
        const inner = JSON.parse(firstText);
        if (Array.isArray(inner?.content) && inner.structuredContent && typeof inner.structuredContent === 'object'
          && !Array.isArray(inner.structuredContent) && !inner.isError) {
          message.params = inner;
          return;
        }
        const reason = inner?.content?.[0]?.text;
        if (inner?.isError === true && typeof reason === 'string' && reason.length <= 240 && !/^\s*[\[{]/u.test(reason)) {
          message.params = { isError: true, content: [{ type: 'text', text: reason }] };
          return;
        }
      } catch {
        // 截断的记录可能包含部分原型、图片或令牌，不把残片作为审阅内容。
      }
    }
    message.params = { isError: true, content: [{ type: 'text', text: '无法读取完整审阅记录，请重新打开当前审阅卡。' }] };
  }

  // 共用客户端先于卡片脚本加载，捕获阶段只规范化本窗口收到的结果，不重发消息。
  window.addEventListener?.('message', restoreHistoryResult, true);

  /** 已确定、已撤销或离开页面时立即释放原请求和对应窗口引用。 */
  function forgetDelivery(id) {
    const delivery = lateDeliveries.get(id);
    if (!delivery) return;
    window.clearTimeout(delivery.expiry);
    lateDeliveries.delete(id);
  }

  /** 卡片原 RPC 已超时，只认原父窗口对同一消息编号的明确接收或拒收。 */
  async function reconcileLateDelivery(event) {
    const message = event.data;
    if (event.source !== window.parent || message?.jsonrpc !== '2.0' || message.method || message.error) return;
    const delivery = lateDeliveries.get(message.id);
    const result = message.result;
    if (!delivery || !result || typeof result !== 'object' || Array.isArray(result)
      || (result.isError !== undefined && typeof result.isError !== 'boolean')) return;
    forgetDelivery(message.id);
    const { rawRequest, target, deliveryId } = delivery;
    const receipt = { ...target, deliveryId, result: result.isError ? 'failed' : 'sent' };
    try {
      await callTool(rawRequest, 'reconcile_workshop_continuation_delivery', receipt);
    } catch {
      if (disconnected) return;
      // 只重试回执；若本次投递已过期，服务端拒绝旧凭据，绝不再发消息。
      try { await callTool(rawRequest, 'reconcile_workshop_continuation_delivery', receipt); }
      catch { return; }
    }
    if (continuation?.requestId === target.requestId) await readStatus();
  }

  window.addEventListener?.('pagehide', () => {
    for (const id of lateDeliveries.keys()) forgetDelivery(id);
  });

  // 沙箱外层无法读取表单。只发送操作标记，文字、附件和拖动数据始终留在当前卡片。
  let editing = false;
  let inspecting = false;

  // 父卡无法访问沙箱 DOM。子卡按请求编号保存按钮引用，不记录输入、附件或工具参数。
  const actionOrigins = new Map();
  const latestAction = new WeakMap();
  let clicked, handoffOrigin, repairEntry;

  /** 重试、换稿或进入只读查看时，旧故障不再提供操作入口。 */
  function removeRepair() {
    repairEntry?.button.remove();
    repairEntry = undefined;
  }

  document.addEventListener?.('click', event => {
    if (!parentDelivery || inspecting) return;
    const origin = event.target?.closest?.('button');
    if (!origin || origin === repairEntry?.button) return;
    if (origin === repairEntry?.origin) removeRepair();
    latestAction.delete(origin);
    clicked = origin;
    // 技术方案可能要先等草稿写完，提交请求不一定在点击当轮发出。
    if (origin.id === 'approve') handoffOrigin = origin;
    // 只覆盖本轮事件及其微任务，后台读取不沿用最近一次点击。
    window.setTimeout(() => { if (clicked === origin) clicked = undefined; }, 0);
  }, true);

  /** 各卡在发出 RPC 前登记。保存成功后的交接可能跨越多轮异步回执，仍归属原提交按钮。 */
  function trackAction(id, method, params) {
    if (!parentDelivery || inspecting) return;
    const name = params?.name;
    const submit = typeof name === 'string' && name.startsWith('submit_');
    const follow = method === 'ui/message' || method === 'workshop/deliver'
      || ['prepare_workshop_continuation', 'read_project_review_submission', 'read_stage5_submission'].includes(name);
    const origin = clicked || ((submit || follow) && handoffOrigin);
    if (!origin) return;
    if (submit || follow) handoffOrigin = origin;
    // 失联的请求可能永远没有回执，限制对已移除节点的持有数量。
    if (actionOrigins.size >= 64) actionOrigins.delete(actionOrigins.keys().next().value);
    actionOrigins.set(id, origin);
    latestAction.set(origin, id);
  }

  /** 只有父卡允许修复的失败回执才挂载入口，点击只请父卡展开独立说明区。 */
  function resolveAction(message) {
    const origin = actionOrigins.get(message.id);
    if (!origin) return;
    actionOrigins.delete(message.id);
    if (inspecting || message.workshopRepair !== true) return;
    const id = message.id;
    // 先让原卡完成错误提示与按钮重绘，再按同一控件定位，不能落到后来聚焦的其他按钮上。
    window.setTimeout(() => {
      if (inspecting || latestAction.get(origin) !== id) return;
      let anchor = origin.isConnected === false ? origin.id && document.getElementById(origin.id) : origin;
      if (anchor?.closest?.('fieldset:disabled') || anchor?.hidden) {
        const retry = document.getElementById('v0-retry');
        if (retry && !retry.hidden) anchor = retry;
      }
      if (!anchor?.after || anchor.hidden || anchor.closest?.('[hidden]')) return;
      removeRepair();
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'workshop-request-repair';
      button.textContent = '请求 AI 修复';
      repairEntry = { button, origin: anchor };
      button.addEventListener('click', event => {
        event.stopPropagation();
        if (!inspecting && repairEntry?.button === button) window.parent.postMessage({
          jsonrpc: '2.0', method: 'ui/notifications/workshop-repair', params: { id },
        }, '*');
      });
      anchor.after(button);
    }, 0);
  }

  /** 只接受父工坊的查看和重连通知，其他窗口不能解除保护。 */
  window.addEventListener?.('message', (event) => {
    if (event.source !== window.parent || event.data?.jsonrpc !== '2.0') return;
    if (!event.data.method) resolveAction(event.data);
    if (event.data.method === 'ui/notifications/workshop-reconnected') setDisconnected(false);
    if (event.data.method === 'ui/notifications/workshop-inspection') {
      inspecting = !event.data.params?.ended;
      if (inspecting) removeRepair();
    }
  });
  window.addEventListener?.('message', reconcileLateDelivery);

  /** 查看原稿时保护附件、输入和拖动数据，提交权限同时由父窗口独立拦截。 */
  function protectInspection(event) {
    if (!inspecting) return;
    const target = event.target;
    if (event.type === 'click' || event.type === 'pointerdown') {
      if (!target?.closest?.('button, input, select, canvas, #preview, .workshop-card-attachment')
        || target.closest('[role="tab"], input[type="text"], input:not([type]), .workshop-view-trigger, .workshop-viewer, .camera-thumbnail')) return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
  }
  for (const event of ['beforeinput', 'drop', 'dragstart', 'click', 'pointerdown', 'submit']) {
    document.addEventListener?.(event, protectInspection, true);
  }

  /** 实际输入才保护当前稿件。单击、聚焦、切换标签或取消选择文件都不产生草稿。 */
  function markEditing() {
    if (!parentDelivery || editing || inspecting) return;
    editing = true;
    window.parent.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/workshop-editing' }, '*');
  }
  for (const event of ['input', 'change']) {
    document.addEventListener?.(event, (event) => {
      // 文件选择与粘贴统一在附件校验成功后登记，避免将超限或空选择算作编辑。
      // 评分筛选和目标分不属于稿件内容，修改它们不应让复评更新被草稿保护拦住。
      if (event?.target?.closest?.('.workshop-quality') && (event.target.tagName === 'SELECT'
        || event.target.type === 'checkbox' || event.target.max === '10')) return;
      if (event?.target?.type !== 'file') markEditing();
    }, true);
  }

  /** 从表单自身的可访问名称建立附件归属，动态重建时沿用相同字段身份。 */
  function fieldIdentity(field) {
    const scope = field.closest?.('[role="tabpanel"], section, article, form')?.id || 'card';
    const fieldLabel = field.getAttribute('aria-label') || field.labels?.[0]?.textContent?.trim()
      || field.getAttribute('placeholder') || field.name || field.id || '输入项';
    // 同一个输入框可随标签切换对象，附件必须保留它原来的审阅范围。
    const selectedTabs = [...(document.querySelectorAll?.('[role="tab"][aria-selected="true"]') || [])]
      .filter((tab) => !tab.closest?.('[hidden]'));
    const tabLabels = selectedTabs.map((tab) => tab.firstElementChild?.textContent?.trim() || tab.textContent?.trim()).filter(Boolean);
    const tabs = selectedTabs.map((tab, index) => tab.id || tabLabels[index]);
    const label = [...tabLabels, fieldLabel].join(' / ').replace(/[\r\n\u0000-\u001f]/gu, ' ').slice(0, 200);
    return { key: JSON.stringify([scope, field.id || `${field.name || ''}:${fieldLabel}`, tabs]), label };
  }

  /** 汇总不同字段附带的文件，用于保持原始字段与文件之间的对应关系。 */
  function entries() {
    return [...attachments.values()].filter((entry) => entry.files.length);
  }

  /** 只有明确标记的多行意见框可以单独发送附件。 */
  function isIsolated(field) {
    return field?.tagName === 'TEXTAREA' && field.getAttribute('data-workshop-attachments') === 'isolated';
  }

  /** 文件增减时通知各审阅卡重新计算提交条件。 */
  function changed() {
    if (typeof window.CustomEvent === 'function') window.dispatchEvent(new CustomEvent('workshop-attachments-changed'));
  }

  /** 标签变化和动态字段重建后，只刷新仍挂载的附件控件。 */
  function renderAttachments() {
    for (const update of activeRenderers) {
      if (update.root.isConnected === false) activeRenderers.delete(update);
      else update();
    }
  }

  /** 仅为明确支持随修改意见提交附件的文本框创建控件。 */
  function mountField(field) {
    if (mounted.has(field)) return;
    const anchor = field.closest?.('label') || field;
    if (!anchor.parentNode) return;
    const identity = fieldIdentity(field);
    const isolated = isIsolated(field) ? { label: identity.label, files: [] } : undefined;
    if (isolated) isolatedAttachments.set(field, isolated);
    const refresh = isolated ? render : renderAttachments;
    /** 在当前选中的章节或条目下读取独立的附件草稿。 */
    function currentEntry() {
      if (isolated) return isolated;
      const identity = fieldIdentity(field);
      let entry = attachments.get(identity.key);
      if (!entry) {
        entry = { ...identity, files: [] };
        attachments.set(identity.key, entry);
      }
      return entry;
    }
    const root = document.createElement('span');
    root.className = 'workshop-card-attachment';
    const chooser = document.createElement('input');
    chooser.type = 'file';
    chooser.multiple = true;
    chooser.hidden = true;
    chooser.setAttribute('aria-label', `为${identity.label}选择附件`);
    const add = document.createElement('button');
    add.type = 'button';
    add.textContent = '添加附件';
    add.title = '也可在输入框中粘贴图片或文件';
    add.setAttribute('aria-label', `为${identity.label}添加附件`);
    const list = document.createElement('ul');
    list.className = 'workshop-card-attachment-list';
    list.setAttribute('aria-label', `${identity.label}的附件`);
    const status = document.createElement('span');
    status.setAttribute('role', 'status');
    root.append(add, chooser, list, status);
    anchor.after(root);
    mounted.add(field);

    /** 附件控件单独更新，避免破坏正在输入的表单和焦点。 */
    function render() {
      const entry = currentEntry();
      chooser.setAttribute('aria-label', `为${entry.label}选择附件`);
      add.setAttribute('aria-label', `为${entry.label}添加附件`);
      list.setAttribute('aria-label', `${entry.label}的附件`);
      add.disabled = field.disabled || field.readOnly;
      add.hidden = add.disabled;
      // 等待交接时保留选中的文件名，输入恢复后再显示添加按钮。
      root.hidden = field.hidden || (add.hidden && !entry.files.length);
      list.replaceChildren(...entry.files.map((file, index) => {
        const item = document.createElement('li');
        const name = document.createElement('span');
        name.textContent = file.name;
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.textContent = '移除';
        remove.setAttribute('aria-label', `移除附件${file.name}`);
        remove.disabled = add.disabled || sending;
        remove.addEventListener('click', () => {
          // 发送锁可能在上次渲染之后才取得，避免序列化期间删除文件。
          if (sending) return;
          entry.files.splice(index, 1);
          refresh();
          changed();
        });
        item.append(name, remove);
        return item;
      }));
    }
    /** 选择与粘贴共用限额，独立意见按单个输入框计数，其余按整卡计数。 */
    function addFiles(selected) {
      if (!selected.length || field.disabled || field.readOnly || field.hidden || sending || inspecting) return false;
      const existing = isolated ? isolated.files : entries().flatMap((item) => item.files);
      const total = existing.reduce((size, file) => size + file.size, 0)
        + selected.reduce((size, file) => size + file.size, 0);
      if (total > 10 * 1024 * 1024) status.textContent = '附件总大小不能超过 10 MiB。';
      else if (existing.length + selected.length > 20) status.textContent = '附件最多支持 20 个文件。';
      else {
        currentEntry().files.push(...selected);
        markEditing();
        status.textContent = '';
        refresh();
        changed();
      }
      return true;
    }
    add.addEventListener('click', () => chooser.click());
    chooser.addEventListener('change', () => {
      addFiles(Array.from(chooser.files || []));
      chooser.value = '';
    });
    field.addEventListener('paste', (event) => {
      const data = event.clipboardData;
      const files = Array.from(data?.files || []);
      // 某些宿主只通过剪贴板条目给出截图。同一批文件只读取一次，纯文字仍由浏览器处理。
      const selected = files.length ? files : Array.from(data?.items || [])
        .filter((item) => item.kind === 'file').map((item) => item.getAsFile()).filter(Boolean);
      if (addFiles(selected)) event.preventDefault();
    });
    render.root = root;
    // 独立框不随标签切换，避免全局渲染集合强引用已卸载的节点与文件。
    if (!isolated) activeRenderers.add(render);
    fieldRenderers.set(field, render);
    render();
  }

  /** 动态插入的字段与首次渲染采用同一组件。 */
  function scan(root) {
    if (!root?.querySelectorAll) return;
    if (root.matches?.(attachmentField)) mountField(root);
    for (const field of root.querySelectorAll(attachmentField)) mountField(field);
  }

  /** 将字节编码为 MCP 内容块，附带文件名和来源字段供对话识别。 */
  async function contentBlocks(selected) {
    const blocks = [];
    for (const entry of selected) {
      for (const file of entry.files) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        let binary = '';
        for (let offset = 0; offset < bytes.length; offset += 8192) {
          binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
        }
        const data = window.btoa(binary);
        const mimeType = file.type || 'application/octet-stream';
        const displayName = file.name.replace(/[\r\n\u0000-\u001f]/gu, ' ').slice(0, 255);
        blocks.push({ type: 'text', text: `字段「${entry.label}」的附件：${displayName}` });
        if (['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(mimeType)) blocks.push({ type: 'image', data, mimeType });
        else blocks.push({ type: 'resource', resource: {
          uri: `attachment://workshop/${encodeURIComponent(file.name)}`, name: file.name, mimeType, blob: data,
        } });
      }
    }
    return blocks;
  }

  /** 展示实际已知的交接阶段，等待与送达由服务器状态决定。 */
  function showStatus(status, detail) {
    // 按投递回执更新引导，避免本地保留的决定被误读为已送达。
    window.workshopReviewGuide?.delivery?.(status);
    const labels = { registered: '等待发送给 Codex。', delivering: '正在发送给 Codex…', queuing: '正在交给工坊编辑器…',
      'ack-failed': '未能确认审阅卡已打开，请重新打开卡片。',
      'delivery-unknown': '发送结果尚未确定，请查询状态。', waiting: '宿主已接收，等待 Codex 处理。',
      running: 'Codex 正在准备下一审阅…', 'review-ready': '下一审阅已登记，等待打开。',
      opened: '下一审阅已就绪。', blocked: '工作流遇到阻塞，请查看当前项目状态。', completed: '本轮工作已完成。', notified: '已通知 Codex。' };
    const statusSlot = document.querySelector?.('[data-workshop-status]');
    if (!notice && document.body?.append) {
      notice = document.createElement('p');
      notice.className = 'workshop-card-continuation';
      notice.setAttribute('role', 'status');
      notice.setAttribute('aria-live', 'polite');
      recovery = document.createElement('button');
      recovery.type = 'button';
      recovery.className = 'workshop-card-continuation-retry';
      recovery.addEventListener('click', () => { void recover(); });
      (statusSlot || document.body).append(notice, recovery);
    }
    if (notice) {
      notice.setAttribute('data-workshop-state', status);
      notice.textContent = `${labels[status] || ''}${status === 'blocked' && typeof detail === 'string' ? ` ${detail}` : ''}`;
    }
    if (recovery) {
      // 整卡已有手动发送和重试入口，只有服务端阻断或状态未知交给共用恢复按钮。
      recovery.hidden = !['blocked', 'delivery-unknown'].includes(status)
        && (status !== 'registered' || statusSlot?.getAttribute('data-workshop-status') === 'card');
      recovery.textContent = status === 'delivery-unknown' ? '查询状态' : '重试继续';
      recovery.disabled = sending || readingStatus;
    }
  }

  /** 明确失败或阻断由用户重试，同一请求结果未知时只查询状态。 */
  async function recover() {
    const current = continuation;
    if (!identity(current) || !continuationRequest || sending || readingStatus) return;
    if (current.status === 'delivery-unknown') {
      await readStatus();
      return;
    }
    if (!['registered', 'blocked'].includes(current.status)) return;
    if (!current.resetNotification) pendingDelivery = true;
    try {
      await request(continuationRequest, 'ui/message', {
        ...(current.resetNotification && { _workshopReset: current }),
        role: 'user', content: [{ type: 'text', text: current.message }],
      });
    } catch (error) {
      if (notice) notice.textContent = error.message || '请求未完成，请重试。';
    } finally {
      if (recovery) recovery.disabled = false;
    }
  }

  /** 限定为服务端颁发的工作项和请求身份，避免把其他业务字段当作交接。 */
  function identity(value) {
    if (!value || typeof value.projectPath !== 'string' || typeof value.workItemPath !== 'string'
      || typeof value.requestId !== 'string') return null;
    return { projectPath: value.projectPath, workItemPath: value.workItemPath, requestId: value.requestId };
  }

  /** 只记录服务端登记的最新请求，等待明确的查询或前台激活。 */
  function acceptContinuation(value, rawRequest) {
    if (!identity(value)) return;
    continuation = value;
    continuationRequest = rawRequest;
    showStatus(value.noticeOnly && value.status === 'completed' ? 'notified' : value.status, value.detail);
  }

  /** 服务端工具错误需要交给原卡片显示，保留附件和当前草稿。 */
  async function callTool(rawRequest, name, args) {
    try {
      const result = await rawRequest('tools/call', { name, arguments: args });
      // 交接内部调用失败时，将服务端脱敏位置交给父工坊，避免只剩通用提示。
      if (result?.isError) throw Object.assign(new Error(result.content?.find((item) => item.type === 'text')?.text || '操作未完成。'),
        { diagnostic: result.structuredContent?.diagnostic });
      return result?.structuredContent;
    } catch (error) {
      checkTransport(error);
      throw error;
    }
  }

  /** 只在再次返回前台时读取待办，可见性和焦点事件共享一次机会。 */
  function resume(event) {
    if (event.type === 'blur' || document.hidden) {
      active = false;
      return;
    }
    if (active || disconnected || sending || !continuation || ['opened', 'blocked', 'completed'].includes(continuation.status)) return;
    active = true;
    void readStatus();
  }
  window.addEventListener?.('focus', resume);
  window.addEventListener?.('blur', resume);
  document.addEventListener?.('visibilitychange', resume);

  /** 仅更新同一请求，旧卡或旧响应不能覆盖较新的审阅状态。 */
  async function readStatus() {
    const current = continuation;
    if (readingStatus || !identity(current) || !continuationRequest) return;
    readingStatus = true;
    try {
      const next = await callTool(continuationRequest, 'read_workshop_continuation', identity(current));
      if (continuation !== current || next?.requestId !== current.requestId) return;
      continuation = { ...current, ...next };
      // 已登记状态可能早于本轮本机转发，在途期间继续显示正在发送。
      if (!(sending && continuation.status === 'registered')) showStatus(continuation.status, continuation.detail);
    } catch { /* 保留最后一次可信状态，等待用户再次查询。 */ }
    finally {
      readingStatus = false;
      if (recovery) recovery.disabled = sending;
    }
  }

  /** 同一回执共享本次请求，失败后保留卡片，重新开卡才再次确认。 */
  function acknowledgeReceipt(receipt, rawRequest) {
    const { receiptId } = receipt;
    if (acknowledging.has(receiptId)) return acknowledging.get(receiptId);
    const attempt = callTool(rawRequest, 'ack_workshop_continuation_opened', receipt).then(() => {
      acknowledged.add(receiptId);
      if (notice?.getAttribute('data-workshop-state') === 'ack-failed') showStatus('');
    }, () => {
      showStatus('ack-failed');
    }).finally(() => acknowledging.delete(receiptId));
    acknowledging.set(receiptId, attempt);
    return attempt;
  }

  /** 确认消息直接携带真实审阅结果，服务端已登记的续作消息拥有优先权。 */
  function reviewHandoffText(snapshot) {
    if (typeof snapshot?.workshopContinuation?.message === 'string' && snapshot.workshopContinuation.message.trim()) {
      return snapshot.workshopContinuation.message;
    }
    if (typeof snapshot?.handoffText === 'string' && snapshot.handoffText.trim()) return snapshot.handoffText;
    const title = snapshot?.title || '当前卡片';
    const feedback = typeof snapshot?.feedback === 'string' ? snapshot.feedback.trim() : '';
    if (snapshot?.decision === 'ROUTES_SELECTED') return `《${title}》的技术路线已选择。请按所选路线同步相关章节，校验一致后直接继续。仅在新增选项、出现待决问题或改动超出范围时回原卡询问。`;
    return snapshot?.decision === 'REJECTED'
      ? `审阅《${title}》需要修改。${feedback ? `\n用户意见「${feedback}」` : ''}\n请完成修改并重新送审。`
      : `审阅《${title}》已确认。请继续准备下一审阅。`;
  }

  /** 首份有效卡片快照携带的回执用于确认下一张卡真正打开。 */
  function open(snapshot, rawRequest) {
    window.workshopQualityActions?.(snapshot, rawRequest);
    if (typeof snapshot?.editorSession === 'string') editorId = snapshot.editorSession;
    if (snapshot?.decisionRef && snapshot.reviewVersion === uncertainReview) uncertainReview = undefined;
    if (snapshot?.workshopContinuation) acceptContinuation(snapshot.workshopContinuation, rawRequest);
    if (snapshot?.workshopContinuation) pendingDelivery = true;
    const receipt = snapshot?.continuationReceipt;
    if (identity(receipt) && typeof receipt.receiptId === 'string' && !acknowledged.has(receipt.receiptId)) {
      return acknowledgeReceipt(receipt, rawRequest);
    }
  }

  /** 父卡重连已核对项目和材料，只更新同轮待审卡的令牌，保留用户输入和未核实状态。 */
  function reconnectProjectReview(snapshot, next) {
    if (snapshot?.decision !== 'PENDING' || !snapshot.reconnectKey || !next?.reviewVersion
      || snapshot.reviewVersion !== next.reviewVersion || !next.token || !next.editorSession) return;
    snapshot.token = next.token;
    snapshot.editorSession = editorId = next.editorSession;
  }

  /** 项目卡只在本轮、原稿、原工作项内恢复正式决定，具体选项由原卡核对后再绑定交接。 */
  async function submitProjectReview(rawRequest, snapshot, params) {
    const { reviewVersion, projectPath, workItemPath } = snapshot;
    if (!snapshot.token || !reviewVersion || !snapshot.reconnectKey || snapshot.token !== params.arguments.token) {
      throw new Error('无法核对当前审阅轮次，请返回阶段详情重新打开。');
    }
    /** 提交与回读都必须带有本次决定的原始续作，不能为不明结果重新创建通知。 */
    function verified(value) {
      const target = identity(value?.workshopContinuation);
      return value?.token === snapshot.token && value.reviewVersion === reviewVersion && value.reviewKind === snapshot.reviewKind
        && value.projectPath === projectPath && value.workItemPath === workItemPath
        && value.decisionSource === 'panel' && value.decisionRef?.path
        && target?.requestId && target.projectPath === projectPath && target.workItemPath === workItemPath;
    }
    /** 回读自身也可能超时。保留未核实标记，让下一次点击先查询，避免重复写入。 */
    async function recover() {
      let saved;
      try {
        saved = await callTool(rawRequest, 'read_project_review_submission', { token: snapshot.token });
      } catch (error) {
        throw new Error(`尚未核实审阅结果，已保留输入。再次点击将先核对原决定。${error.message}`);
      }
      if (verified(saved)) return saved;
      if (saved?.token === snapshot.token && saved.reviewVersion === reviewVersion && saved.decision === 'PENDING'
        && !saved.decisionRef && !saved.workshopContinuation) {
        uncertainReview = undefined;
        return;
      }
      throw new Error('无法核实本次审阅结果，已保留输入，请返回阶段详情核对。');
    }
    if (uncertainReview === reviewVersion) {
      const saved = await recover();
      if (saved) return { structuredContent: saved };
      // 仅在用户主动重试且已查明仍待审时写入，回读期间父卡可能已切换同轮令牌。
      params = { ...params, arguments: { ...params.arguments, token: snapshot.token } };
    }
    let result;
    try {
      result = await rawRequest('tools/call', params);
    } catch { /* 连接中断或超时都不能证明写入失败，只能从原会话核对。 */ }
    uncertainReview = reviewVersion;
    // 归档或续作登记也可能在决定落盘后报错。展示原错误，下一次点击仍须先回读。
    if (result?.isError) return result;
    if (verified(result?.structuredContent)) return result;
    const saved = await recover();
    if (saved) return { structuredContent: saved };
    throw new Error('本轮尚未保存审阅决定，已保留输入，请再次确认。');
  }

  /** 由持有宿主连接的窗口完成领取、发送和结算，避免子卡销毁后留下无人结算的凭据。 */
  async function deliver(rawRequest, { target, message, hasAttachments }) {
    const delivery = await callTool(rawRequest, 'begin_workshop_continuation_delivery', target);
    if (delivery?.canSend || !['delivering', 'delivery-unknown'].includes(delivery?.status)) {
      for (const [id, item] of lateDeliveries) {
        if (item.target.requestId === target.requestId) forgetDelivery(id);
      }
    }
    if (!delivery?.canSend) {
      const sent = ['waiting', 'running', 'review-ready', 'opened', 'completed'].includes(delivery?.status);
      const error = hasAttachments ? '请求已发出，附件仍保留，请在下一次审阅时提交。'
        : sent ? undefined : delivery?.status === 'delivery-unknown'
          ? '发送结果尚未确定，请查询状态。' : '当前请求正在处理，请等待。';
      return { state: delivery, result: {}, error };
    }
    const { deliveryId } = delivery;
    if (typeof deliveryId !== 'string' || !deliveryId) throw new Error('发送凭据缺失，请重试。');
    let result;
    let error;
    let outcome = 'unknown';
    // 先让其他窗口看到等待状态。继续保留原宿主调用，迟到的确定答复仍归本次发送所有。
    let uncertain = false;
    const delayed = window.setTimeout?.(() => {
      if (disconnected) return;
      uncertain = true;
      void callTool(rawRequest, 'finish_workshop_continuation_delivery', { ...target, deliveryId, result: 'unknown' })
        .catch(() => { /* 本次原始调用结束后仍会持同一凭据结算。 */ });
    }, 10000);
    try {
      result = await rawRequest('ui/message', message, (id) => {
        // 只保存最少的结算信息，原消息正文和附件不进入迟到回执表。
        const expiry = window.setTimeout(() => forgetDelivery(id), 5 * 60 * 1000);
        lateDeliveries.set(id, { rawRequest, target, deliveryId, expiry });
      });
      if (result?.isError) {
        error = result.content?.find((item) => item.type === 'text')?.text || '宿主未接收消息。';
        checkTransport(error);
        if (!disconnected) outcome = 'failed';
      } else outcome = 'sent';
    } catch (cause) {
      // 连接超时不能证明宿主未收到，只有明确拒绝才允许重新发送。
      checkTransport(cause);
      error = cause.message || '无法核实消息是否送达。';
    } finally {
      window.clearTimeout?.(delayed);
    }
    const receipt = { ...target, deliveryId, result: outcome };
    // 传输中断后不能推断消息被拒绝。已有明确答复时仍须结算原始回执。
    if (disconnected && outcome === 'unknown') return { state: { ...target, status: 'delivery-unknown' }, result, error };
    // 只有原窗口收到宿主的明确答复才能核实投递；宿主超时仍只能原样登记未知。
    const settle = (retry) => callTool(rawRequest, (uncertain || retry) && outcome !== 'unknown'
      ? 'reconcile_workshop_continuation_delivery' : 'finish_workshop_continuation_delivery', receipt);
    let state;
    try {
      state = await settle(false);
    } catch (cause) {
      // 结算允许携带原凭据幂等重试。绝不因结算失败而再次发送对话消息。
      try {
        if (disconnected) throw cause;
        state = await settle(true);
      } catch {
        state = { ...target, status: 'delivery-unknown' };
        error ||= '发送回执未能保存，请核对当前对话。';
      }
    }
    return { state, result, error };
  }

  /** 回退、返修和平台重发各自独立投递，只发该回执的正文，不占用新稿的附件及发送锁。 */
  async function sendOperation(rawRequest, receipt, content) {
    const target = identity(receipt);
    if (!target || !receipt.message || receipt.message !== content?.[0]?.text) {
      throw new Error('本次操作的通知凭据不完整，请核对发送状态。');
    }
    const message = { role: 'user', content: [{ type: 'text', text: receipt.message }] };
    const current = { ...receipt, resetNotification: true };
    if (!sending && !pendingDelivery) {
      acceptContinuation(current, rawRequest);
      showStatus(localHost ? 'queuing' : 'delivering');
    }
    // 本机编辑器只排队，由项目聊天的宿主持有实际发送权。
    if (localHost) {
      const result = await rawRequest('ui/message', { ...message, workshopContinuation: receipt });
      if (result?.isError) throw new Error('宿主未接收消息。');
      if (continuation === current) showStatus(receipt.noticeOnly ? 'notified' : 'waiting');
      return result;
    }
    const response = await deliver(rawRequest, { target, message, hasAttachments: false });
    if (continuation === current && response.state) acceptContinuation({ ...current, ...response.state }, rawRequest);
    if (response.error || !response.state) throw new Error(response.error || '未收到操作通知的发送结果。');
    return response.result;
  }

  /** 独立意见只允许发送本卡已挂载的输入框，字段引用与消息参数分开传递。 */
  async function sendFeedback(rawRequest, field, text) {
    if (localHost) throw new Error('请在对话中发送意见。');
    if (!isIsolated(field) || !isolatedAttachments.has(field) || field.isConnected === false || typeof text !== 'string') {
      throw new Error('无法核对当前意见输入框或消息内容。');
    }
    return request(rawRequest, 'ui/message', {
      role: 'user', content: [{ type: 'text', text }], _workshopFeedbackOnly: true,
    }, field);
  }

  /** 所有卡片的工具调用和对话交接共用防重复与附件序列化。 */
  async function request(rawRequest, method, params, feedbackField) {
    if (method !== 'ui/message') {
      let result;
      try {
        // 只有装载了查看器的工坊页面才声明可切换宿主显示模式。
        if (method === 'ui/initialize' && window.workshopViewer) {
          params = { ...params, appCapabilities: { ...params.appCapabilities, availableDisplayModes: ['inline', 'fullscreen'] } };
        }
        result = await rawRequest(method, params);
        if (result?.isError) checkTransport(result.content?.find((item) => item.type === 'text')?.text);
      } catch (error) {
        checkTransport(error);
        throw error;
      }
      if (method === 'ui/initialize') {
        localHost = result?.hostInfo?.name === 'App 制作工坊';
        parentDelivery = result?.hostCapabilities?.workshopDelivery === true;
        window.workshopViewer?.connect(rawRequest, result?.hostContext, parentDelivery);
      }
      const next = result?.structuredContent?.workshopContinuation
        || result?.structuredContent?.handoff?.workshopContinuation;
      // 重置和手动返修各自携带回执，不得覆盖审阅卡正在等待投递的决定。
      if (next && !['apply_app_workshop_reset', 'apply_app_workshop_review_reset', 'prepare_workshop_draft_reset', 'prepare_workshop_repair'].includes(params?.name)) {
        acceptContinuation(next, rawRequest);
        pendingDelivery = true;
      }
      return result;
    }
    const { _workshopForwarded, _workshopFeedbackOnly, _workshopReset, ...messageParams } = params;
    if (_workshopReset) return sendOperation(rawRequest, _workshopReset, params.content);
    const instruction = params?.content?.find?.((item) => item.type === 'text')?.text || '';
    // 平台重发只有原始待办指令。先由服务端核验任务和当前材料，不能沿用另一条尚未发出的决定。
    if (!_workshopFeedbackOnly && instruction.includes(' 调用 read_platform_release_request')) {
      if (!localHost && !editorId) throw new Error('工坊续作尚未绑定，请刷新当前卡片后重试。');
      const prepared = await callTool(rawRequest, 'prepare_workshop_continuation', {
        ...(editorId && { editorId }), message: instruction,
      });
      const receipt = prepared?.workshopContinuation || prepared;
      if (!identity(receipt)) throw new Error('平台请求已变化，请刷新当前卡片。');
      if (continuation?.requestId === receipt.requestId) pendingDelivery = false;
      return sendOperation(rawRequest, receipt, [{ type: 'text', text: receipt.message }]);
    }
    if (sending) throw new Error('当前请求正在发送，请等待。');
    sending = true;
    // 附件编码可能晚于点击事件结束，先记住本次发送的真实入口。
    if (clicked) handoffOrigin = clicked;
    const isolated = isolatedAttachments.get(feedbackField);
    // 仅转发意见时复用发送锁和附件处理，不借用旧决定的续作身份。
    let current = !_workshopFeedbackOnly && pendingDelivery ? continuation : undefined;
    let target = identity(current);
    try {
      const content = _workshopForwarded ? [] : await contentBlocks(isolated ? [isolated] : entries());
      const original = Array.isArray(params?.content) ? params.content : [];
      if (!target && !_workshopFeedbackOnly && (localHost || editorId)) {
        const text = original.find((item) => item.type === 'text')?.text;
        if (typeof text === 'string' && text) {
          const prepared = await callTool(rawRequest, 'prepare_workshop_continuation', {
            ...(editorId && { editorId }), message: text,
          });
          current = prepared?.workshopContinuation || prepared;
          target = identity(current);
          if (!target) throw new Error('续作请求未能登记。');
          acceptContinuation(current, rawRequest);
          pendingDelivery = true;
        }
      }
      // 专项动作的内部参数只交给已登记的续作；缺少绑定时不能把路径或令牌直接发进对话。
      if (!target && (/^\$app-creator-workshop:/u.test(instruction) || /调用 read_platform_release_request/u.test(instruction))) {
        throw new Error('工坊续作尚未绑定，请刷新当前卡片后重试。');
      }
      // 独立意见由输入框自己提示结果，不覆盖进行中的审阅状态或草稿保护。
      if (!isolated) showStatus(localHost ? 'queuing' : 'delivering');
      const message = target && typeof current.message === 'string'
        ? [{ type: 'text', text: current.message }, ...original.slice(1)] : original;
      const payload = { ...messageParams, content: [...message, ...content],
        ...(localHost && _workshopFeedbackOnly && !isolated && { _workshopFeedbackOnly: true }),
        ...(localHost && current ? { workshopContinuation: current } : {}) };
      let result;
      if (target && !localHost) {
        const input = { target, message: payload, hasAttachments: content.length > 0 };
        // 子卡先把完整附件和发送意图一次交给父卡，发送权不经过子窗口往返。
        const response = parentDelivery ? await rawRequest('workshop/deliver', input) : await deliver(rawRequest, input);
        if (response?.state) acceptContinuation({ ...current, ...response.state }, rawRequest);
        if (response?.error || !response?.state) throw new Error(response?.error || '未收到发送结果，请核对当前对话。');
        result = response.result;
      } else {
        result = await rawRequest(method, payload);
        if (result?.isError) throw new Error(result.content?.find((item) => item.type === 'text')?.text || '宿主未接收消息。');
        if (isolated) {
          if (result?.error) throw new Error(result.error.message || result.error);
          // 父卡按剩余草稿决定是否释放编辑占用，后续新输入需要重新通知父卡。
          editing = false;
          isolated.files.length = 0;
          fieldRenderers.get(feedbackField)();
          changed();
          return result;
        }
        showStatus('waiting');
      }
      editing = false;
      if (!_workshopFeedbackOnly) pendingDelivery = false;
      if (!_workshopForwarded) {
        for (const entry of attachments.values()) {
          entry.files.length = 0;
        }
        renderAttachments();
        changed();
      }
      return result;
    } catch (error) {
      checkTransport(error);
      if (!isolated && (!target || localHost)) showStatus('');
      throw error;
    } finally {
      sending = false;
      handoffOrigin = undefined;
      if (recovery) recovery.disabled = readingStatus;
    }
  }

  window.workshopCardClient = {
    /** 本地编辑器只能发送获准的交接，阶段概览据此关闭自由消息。 */
    get localHost() { return localHost; },
    sendFeedback, open, submitProjectReview, reconnectProjectReview, deliver, reviewHandoffText, markEditing, setDisconnected, trackAction,
    /** 普通请求不接收独立字段引用，只有 sendFeedback 可以指定输入框。 */
    request: (rawRequest, method, params) => request(rawRequest, method, params),
    forward: (rawRequest, params) => request(rawRequest, 'ui/message', { ...params, _workshopForwarded: true }),
    /** 独立字段即使还未挂载，也不能误用普通审阅草稿的附件状态。 */
    hasAttachments: (field) => isIsolated(field) ? Boolean(isolatedAttachments.get(field)?.files.length) : entries().length > 0,
    /** 无文字但提供附件时，审阅决定仍须进入修改处理。 */
    attachmentFeedback: () => entries().length ? '请结合本次提交的附件处理对应字段。' : '',
  };

  /** 监听编辑器动态出现的文本框以及只读和提交状态变化。 */
  function observeFields() {
    scan(document.body);
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.type === 'attributes') {
          if (mutation.attributeName === 'aria-selected') renderAttachments();
          else fieldRenderers.get(mutation.target)?.();
        }
        else for (const node of mutation.addedNodes) scan(node);
      }
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'readonly', 'hidden', 'aria-selected'] });
  }
  if (typeof window.MutationObserver === 'function') {
    if (document.body) observeFields();
    else document.addEventListener('DOMContentLoaded', observeFields, { once: true });
  }
})();
