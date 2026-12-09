(() => {
  'use strict';

  const pending = new Map();
  const delivered = new Set();
  let nextId = 0;
  let editorId = '';
  let revision = 0;
  let busy = false;
  let timer;
  let entry;
  let button;
  let notice;
  let fallback;
  let selection;

  const style = document.createElement('style');
  style.textContent = `
    body button:not(#workshop-platform-release *):not([role="tab"]):not(.workshop-stage-button):not([data-workshop-preview-control]):not(.workshop-editor-open):not(#refresh):not(#workshop-refresh):not(#image-size):not(#image-retry):not(#model-reset):not(#model-retry):not(#play) { display: none !important; }
    body :is(input, textarea, select):not(#workshop-platform-release *):not(#workshop-image-generation *) { pointer-events: none; }
    body .workshop-reset, body .tab-action-buttons, body .option-actions { display: none !important; }
    body #feedback, body label[for="feedback"], body #description, body label[for="description"],
    body #layout-detail, body #bounds-fields, body #bounds-help, body #tree-tip,
    body .workshop-editor-only { display: none !important; }
    .workshop-editor-entry { margin: 12px auto; padding: 10px; max-width: 1080px; }
    .workshop-editor-entry a { margin-left: 12px; }
    .workshop-editor-entry p { margin: 6px 0; }
  `;
  document.head.append(style);

  /** 使用独立请求编号，避免与现有卡片的协议请求互相覆盖。 */
  function request(method, params) {
    return window.workshopCardClient
      ? window.workshopCardClient.request(rawRequest, method, params)
      : rawRequest(method, params);
  }

  /** 保留卡片各自的请求编号与宿主答复处理。 */
  function rawRequest(method, params) {
    const id = `workshop-editor-preview-${++nextId}`;
    return new Promise((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        pending.delete(id);
        reject(new Error('请求超时，请重试。'));
      }, 30000);
      pending.set(id, { resolve, reject, timeout });
      window.parent.postMessage({ jsonrpc: '2.0', id, method, params }, '*');
    });
  }

  /** 将协议错误转换为卡片内可读的提示。 */
  async function callTool(name, args) {
    const result = await request('tools/call', { name, arguments: args });
    if (result?.isError) throw new Error(result.content?.find((item) => item.type === 'text')?.text || '操作未完成。');
    if (!result?.structuredContent) throw new Error('服务未返回编辑器信息。');
    return result.structuredContent;
  }

  /** 仅首次接收审阅身份，后续通知不能将卡片切到其他会话。 */
  function setSession(snapshot) {
    if (editorId || typeof snapshot?.editorSession !== 'string' || !snapshot.editorSession) return;
    editorId = snapshot.editorSession;
    if (!snapshot.editorSelection?.platformRequestId) window.workshopCardClient?.open(snapshot, rawRequest);
    if (entry) entry.hidden = false;
    if (button) button.disabled = false;
  }

  /** 将已提交的审阅交还当前聊天，送达后才确认并清理队列。 */
  async function pollHandoff() {
    if (!editorId || busy) return;
    busy = true;
    try {
      const state = await callTool('read_workshop_editor_handoff', { editorId, knownRevision: revision });
      if (Number.isSafeInteger(state.revision) && state.revision !== revision) {
        revision = state.revision;
        window.dispatchEvent(new CustomEvent('workshop-editor-updated', { detail: state.snapshot }));
      }
      const item = state.handoff;
      const content = Array.isArray(item?.content) && item.content.length ? item.content
        : typeof item?.text === 'string' && item.text ? [{ type: 'text', text: item.text }] : [];
      if (typeof item?.id !== 'string' || !content.length) return;
      if (!delivered.has(item.id)) {
        const sent = window.workshopCardClient
          ? await window.workshopCardClient.forward(rawRequest, { role: 'user', content,
            ...(item.feedbackOnly && { _workshopFeedbackOnly: true }) })
          : await request('ui/message', { role: 'user', content });
        if (sent?.isError) throw new Error('未能通知当前聊天。');
        delivered.add(item.id);
      }
      await callTool('read_workshop_editor_handoff', { editorId, ackId: item.id, knownRevision: revision });
      delivered.delete(item.id);
      if (notice) notice.textContent = '审阅结果已交给 Codex。';
    } catch (error) {
      if (notice) notice.textContent = `同步状态失败，正在重试。 ${error.message}`;
    } finally {
      busy = false;
    }
  }

  /** 打开绑定当前卡片的编辑会话，并把连接和启动结果返回给发起操作的按钮。 */
  async function openEditor(target = selection) {
    if (!editorId || !button) return { opened: false, message: '编辑器连接尚未就绪，请刷新卡片后重试。' };
    if (button.disabled) return { opened: false, message: '工坊编辑器正在打开。' };
    button.disabled = true;
    notice.textContent = '正在打开编辑器…';
    fallback.hidden = true;
    try {
      const result = await callTool('open_workshop_editor', { editorId, ...(target ? { selection: target } : {}) });
      if (typeof result.url === 'string') {
        const url = new URL(result.url);
        if (url.protocol === 'http:' && url.hostname === '127.0.0.1' && !url.username && !url.password) {
          fallback.href = url.href;
          fallback.hidden = false;
        }
      }
      const opened = result.opened !== false;
      notice.textContent = opened ? '请在编辑器中完成操作。' : '浏览器未自动打开，请使用上方编辑器链接。';
      if (!timer) timer = window.setInterval(() => { void pollHandoff(); }, 2000);
      void pollHandoff();
      return { opened, message: notice.textContent };
    } catch (error) {
      notice.textContent = error.message || '未能打开编辑器，请重试。';
      return { opened: false, message: notice.textContent };
    } finally {
      button.disabled = false;
    }
  }

  /** 创建卡片统一入口，所有输入与提交操作留在独立编辑器。 */
  function mount() {
    entry = document.createElement('section');
    entry.className = 'workshop-editor-entry';
    entry.hidden = !editorId;
    button = document.createElement('button');
    button.type = 'button';
    button.className = 'workshop-editor-open';
    button.textContent = '打开工坊编辑器';
    button.disabled = !editorId;
    button.addEventListener('click', () => { void openEditor(); });
    fallback = document.createElement('a');
    fallback.textContent = '打开编辑器链接';
    fallback.target = '_blank';
    fallback.rel = 'noopener noreferrer';
    fallback.hidden = true;
    notice = document.createElement('p');
    notice.setAttribute('role', 'status');
    entry.append(button, fallback, notice);
    document.body.prepend(entry);
  }

  /** 接收本卡片的工具结果，并只处理对应的协议答复。 */
  function receive(event) {
    if (event.source !== window.parent || event.data?.jsonrpc !== '2.0') return;
    const message = event.data;
    if (message.method === 'ui/notifications/tool-result') setSession(message.params?.structuredContent);
    if (message.id === undefined || message.method) return;
    const item = pending.get(message.id);
    if (!item) return;
    pending.delete(message.id);
    window.clearTimeout(item.timeout);
    if (message.error) item.reject(new Error(message.error.message || '操作未完成。'));
    else item.resolve(message.result);
  }

  /** 保存用户当前浏览层级，打开编辑器时恢复到同一位置。 */
  function setSelection(value) {
    selection = value;
  }

  /** 控制只读预览里的表单与拖放，防止键盘或标签默认动作修改草稿。 */
  function guardInput(event) {
    const target = event.target;
    if (!target?.closest) return;
    // 平台卡保存自己的发布材料，与只读阶段预览及其重置保护分开。
    if (target.closest('#workshop-platform-release')?.id === 'workshop-platform-release') return;
    const buttonTarget = target.closest('button');
    const allowedButton = buttonTarget?.matches('[role="tab"], .workshop-stage-button, [data-workshop-preview-control], .workshop-editor-open, #refresh, #workshop-refresh, #image-size, #image-retry, #model-reset, #model-retry, #play');
    if (event.type === 'dragstart' || event.type === 'drop' || event.type === 'submit'
      || (buttonTarget && !allowedButton)
      || target.closest('input, textarea, select, label:has(input)')) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }

  window.workshopEditorPreview = { setSession, setSelection, openEditor };
  for (const eventName of ['dragstart', 'drop', 'submit', 'click', 'keydown']) {
    document.addEventListener(eventName, guardInput, true);
  }
  window.addEventListener('message', receive);
  window.addEventListener('beforeunload', () => window.clearInterval(timer));
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount, { once: true });
  else mount();
})();
