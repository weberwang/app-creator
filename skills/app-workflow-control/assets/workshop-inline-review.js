(() => {
  'use strict';

  /** 参考来源只允许公开的 HTTP(S) 地址，避免子卡打开本机服务。 */
  function publicReference(value) {
    const url = new URL(value);
    const host = url.hostname.toLowerCase().replace(/\.$/u, '');
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password
      || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || !host.includes('.')) return false;
    const parts = host.split('.').map(Number);
    if (parts.length === 4 && parts.every(Number.isInteger)) {
      const [first, second] = parts;
      if (first === 0 || first === 10 || first === 127 || first >= 224
        || (first === 169 && second === 254) || (first === 172 && second >= 16 && second <= 31)
        || (first === 192 && second === 168) || (first === 100 && second >= 64 && second <= 127)) return false;
    }
    return true;
  }

  /** 在当前工坊中承载一张已绑定的审阅卡，保留宿主与工具通信边界。 */
  window.mountWorkshopInlineReview = function mountWorkshopInlineReview({ root, rawRequest, onClose }) {
    const panel = document.createElement('section');
    panel.hidden = true;
    panel.setAttribute('aria-label', '审阅卡');
    const back = document.createElement('button');
    back.type = 'button';
    back.textContent = '返回工坊';
    panel.append(back);
    root.after(panel);

    let active;
    let initialized = false;

    /** 关闭视图时清除文档并令迟到的消息失效。 */
    function close() {
      if (!active) return;
      // 提交与发送之间还有附件编码等异步步骤，此时销毁子卡会丢失唯一一份输入。
      if (active.busy) {
        active.closeRequested = true;
        back.textContent = '正在提交，完成后返回工坊';
        return;
      }
      const { frame } = active;
      active = undefined;
      initialized = false;
      panel.hidden = true;
      root.hidden = false;
      frame.remove();
      onClose?.();
    }

    back.addEventListener('click', close);

    /** 失败时留在原卡重试，避免把仍未送达的附件连同视图一起销毁。 */
    function settle(current, success) {
      if (active !== current) return;
      window.clearTimeout?.(current.timer);
      current.busy = false;
      back.textContent = '返回工坊';
      if (success && current.closeRequested) close();
      current.closeRequested = false;
    }

    /** 父卡仅代理本次子会话，工具权限仍由服务端逐次校验。 */
    function requestFor(current, method, params) {
      if (method === 'ui/message') return rawRequest(method, params);
      return rawRequest('tools/call', { name: 'call_workshop_inline_review', arguments: {
        editorId: current.snapshot.editorSession, name: params?.name, arguments: params?.arguments,
      } });
    }

    /** 只转发当前子卡请求，业务调用绑定后台创建的审阅会话。 */
    window.addEventListener('message', async (event) => {
      const current = active;
      if (!current || event.source !== current.frame.contentWindow || event.data?.jsonrpc !== '2.0') return;
      const { id, method, params } = event.data;
      if (method === 'ui/notifications/initialized') {
        if (!initialized) {
          initialized = true;
          current.frame.contentWindow.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/tool-result',
            params: { structuredContent: current.snapshot } }, '*');
        }
        return;
      }
      if (id === undefined || !method) return;
      const submitting = method === 'tools/call' && typeof params?.name === 'string' && (params.name.startsWith('submit_')
        || params?.name === 'prepare_workshop_continuation');
      const sending = method === 'workshop/deliver' || method === 'ui/message';
      if (submitting || sending) {
        window.clearTimeout?.(current.timer);
        current.busy = true;
      }
      try {
        let result;
        if (method === 'ui/initialize') {
          result = { protocolVersion: '2026-01-26', hostCapabilities: { workshopDelivery: true }, hostInfo: { name: 'Codex', version: '1.0' } };
        } else if (method === 'tools/call') {
          if (['begin_workshop_continuation_delivery', 'finish_workshop_continuation_delivery'].includes(params?.name)) {
            throw new Error('卡内续作由工坊统一发送');
          }
          result = await requestFor(current, method, params);
        } else if (method === 'workshop/deliver') {
          // 先收到完整消息，再由父卡持有发送凭据直到结算，不依赖子卡继续应答。
          result = await window.workshopCardClient.deliver(requestFor.bind(null, current), params);
        } else if (method === 'ui/open-link') {
          if (typeof params?.url !== 'string' || !publicReference(params.url)) throw new Error('只能打开公开参考链接');
          result = await rawRequest(method, params);
        } else if (method === 'ui/message') {
          result = await rawRequest(method, params);
        } else throw new Error('当前操作不可用');
        if (active === current) current.frame.contentWindow.postMessage({ jsonrpc: '2.0', id, result }, '*');
        if (sending) settle(current, !result?.error && !result?.isError);
        if (submitting) {
          const value = result?.structuredContent;
          if (!result?.isError && (value?.workshopContinuation || value?.handoff?.workshopContinuation || value?.feedbackOnly
            || (params.name === 'prepare_workshop_continuation' && value?.requestId)
            || params?.arguments?.action === 'approve_entity_deletion')) {
            // 子卡若未能组装消息，解除等待并保留原卡，不自动重发。
            current.timer = window.setTimeout?.(() => settle(current, false), 30000);
          } else settle(current, !result?.isError);
        }
      } catch (error) {
        if (submitting || sending) settle(current, false);
        if (active === current) current.frame.contentWindow.postMessage({ jsonrpc: '2.0', id,
          error: { code: -32603, message: error.message || '操作失败' } }, '*');
      }
    });

    return {
      /** 挂载服务端校验过的完整卡片资源和同一轮审阅快照。 */
      open({ html, snapshot }) {
        if (active?.busy) throw new Error('正在提交审阅，请等待发送完成。');
        if (typeof html !== 'string' || !html.trim() || typeof snapshot?.editorSession !== 'string'
          || !snapshot.editorSession) throw new Error('审阅卡数据不完整，请刷新后重试。');
        if (active) active.frame.remove();
        // 每轮使用独立窗口，旧卡排队中的消息不能作用于新审阅。
        const frame = document.createElement('iframe');
        frame.title = '工坊审阅卡';
        frame.setAttribute('sandbox', 'allow-scripts allow-downloads');
        frame.style.cssText = 'display:block;width:100%;height:75vh;min-height:560px;border:0';
        active = { snapshot, frame };
        initialized = false;
        frame.srcdoc = html;
        panel.append(frame);
        root.hidden = true;
        panel.hidden = false;
      },
    };
  };
})();
