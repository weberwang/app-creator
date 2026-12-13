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

  /** 同一个工坊只监听自身编辑器的更新，空响应不触发阶段重读，后发的通知覆盖尚未消费的旧版本。 */
  window.watchWorkshopRefresh = function watchWorkshopRefresh({ root, snapshot, projectPath, callTool, busy, refresh, reconnect }) {
    const editorId = snapshot.editorSession;
    let revision = snapshot.refreshRevision;
    if (!Number.isSafeInteger(revision) || window.workshopOrcaNative) return;
    let stopped = false;
    let retired = false;
    let reading = false;
    let retry = 1000;
    let pending, nextRead, deferred;

    /** 手动刷新和返回阶段详情也消费同一份通知，避免返回后立即再读一次。 */
    function take() {
      window.clearTimeout(deferred);
      const update = pending;
      pending = undefined;
      return update;
    }

    /** 收到明确重开或卸载通知后丢弃旧卡未消费的请求，迟到的长轮询也不得触发更新。 */
    function stop() {
      stopped = true;
      take();
      window.clearTimeout(nextRead);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', stop);
    }

    /** 等用户离开子卡或结束表单操作再刷新，期间不替换正在编辑的 DOM。 */
    function flush() {
      window.clearTimeout(deferred);
      if (stopped || !pending || document.hidden) return;
      if (!root.isConnected) return stop();
      if (busy() || root.querySelector('#workshop-tracking details[open], #workshop-history details[open], input:focus, textarea:focus, select:focus')) {
        deferred = window.setTimeout(flush, 750);
        return;
      }
      void refresh();
    }

    /** 同时只保留一个长轮询，短时通信失败退避重试，不重复调用实际的工坊刷新。 */
    async function read() {
      if (stopped || reading || document.hidden) return;
      if (!root.isConnected) return stop();
      reading = true;
      let delay = 250;
      try {
        const update = await callTool('read_workshop_refresh', { editorId, revision, projectPath,
          ...(snapshot.current?.path && { workItemPath: snapshot.current.path }) });
        if (stopped) return;
        if (update.retired) {
          retired = true;
          return stop();
        }
        if (!Number.isSafeInteger(update.revision)) throw new Error('工坊刷新版本无效');
        if (update.revision > revision) {
          // 已打开的子窗口保留表单。总览重载时从本页定位原先选中的待审项。
          const focus = snapshot.reviewEntries?.find((entry) => entry.id === snapshot.focusReviewId && entry.openable);
          if (update.reconnected && await reconnect?.(focus && { reviewId: focus.id, workItemPath: focus.workItemPath })) {
            revision = update.revision;
            retry = 1000;
            return;
          }
          revision = update.revision;
          pending = update;
          flush();
        }
        retry = 1000;
      } catch {
        delay = retry;
        retry = Math.min(30000, retry * 2);
      } finally {
        reading = false;
        if (!stopped && !document.hidden) nextRead = window.setTimeout(read, delay);
      }
    }

    /** 切回可见状态后继续原版本的监听，隐藏期间到达的通知只消费一次。 */
    function visibility() {
      window.clearTimeout(nextRead);
      flush();
      void read();
    }
    /** 按项目重新打开审阅后，再尝试接收本页的刷新通知。 */
    function listen() {
      retired = stopped = false;
      document.addEventListener('visibilitychange', visibility);
      window.addEventListener('pagehide', stop, { once: true });
      void read();
    }
    listen();
    return { take, resume() { if (retired && root.isConnected) listen(); } };
  };

  /** 在当前工坊中承载一张已绑定的审阅卡，保留宿主与工具通信边界。 */
  window.mountWorkshopInlineReview = function mountWorkshopInlineReview({ root, rawRequest, onClose }) {
    const panel = document.createElement('section');
    panel.hidden = true;
    panel.setAttribute('aria-label', '审阅卡');
    const back = document.createElement('button');
    back.type = 'button';
    back.textContent = '返回阶段详情';
    panel.append(back);
    root.after(panel);

    let active;
    let initialized = false;
    const drafts = new Map();

    /** 仅重试打开原卡的只读请求。切换阶段后取消本次重试，不重放提交或交接。 */
    async function connect(open, status, current) {
      for (let attempt = 0; ; attempt++) {
        try { return await open(); }
        catch (error) {
          if (!/工坊会话已失效|工坊连接暂不可用|连接已断开|连接超时|connection closed|disconnected/i.test(error.message)) throw error;
          if (!current()) throw error;
          if (attempt) {
            const failure = new Error('暂时无法读取本地项目，请点击「重新连接」重试。');
            failure.reconnect = true;
            throw failure;
          }
          status.textContent = '正在重新连接工坊…';
          await new Promise((resolve) => window.setTimeout(resolve, 500));
          if (!current()) throw error;
        }
      }
    }

    /** 所有卡片共用服务端核验的送审身份，不能仅凭同名条目恢复输入。 */
    function restoreReview(current, next) {
      const previous = current.snapshot;
      if (current.submitted || !next?.token || !next.editorSession || !previous.reconnectKey
        || previous.reconnectKey !== next.reconnectKey || previous.reviewVersion !== next.reviewVersion
        || next.finalizedAt || ['APPROVED', 'REJECTED'].includes(next.decision)) return false;
      current.snapshot = next;
      // 保留子窗口及其表单，只通知它切换至服务端刚核对的凭据。
      current.frame.contentWindow.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/workshop-reconnected',
        params: { editorSession: next.editorSession, token: next.token, reviewVersion: next.reviewVersion } }, '*');
      return true;
    }

    /** 并发读取和自动重连共用一次恢复。旧请求返回时不得覆盖已经切换的卡片。 */
    async function reconnectReview(current) {
      if (!current.reconnecting) {
        current.reconnecting = current.reopen().then(({ snapshot }) => {
          if (active !== current || !restoreReview(current, snapshot)) throw new Error('审阅版本已变化，请返回阶段详情核对新稿。');
        }).finally(() => { current.reconnecting = null; });
      }
      return current.reconnecting;
    }

    /** 仅暂存待审材料的原窗口，附件留在沙箱内。限制重型预览的数量，避免占用整项目内存。 */
    function retainDraft(current) {
      if (!current.entryId || !initialized || current.submitted) return false;
      // 缓存草稿时停止仍在后台播放的音视频。
      current.frame.contentWindow?.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/workshop-hidden' }, '*');
      current.frame.hidden = true;
      drafts.set(current.entryId, current);
      if (drafts.size > 3) discardDraft(drafts.keys().next().value);
      return true;
    }

    /** 已失效或已重新送审的窗口不能在下一轮复用。 */
    function discardDraft(id) {
      drafts.get(id)?.frame.remove();
      drafts.delete(id);
    }

    /** 离开时解除当前通信绑定，已提交或无法重新校验的文档直接清除。 */
    function close(refresh = true) {
      if (!active) return true;
      // 提交与发送之间还有附件编码等异步步骤，此时销毁子卡会丢失唯一一份输入。
      if (active.busy) {
        if (refresh) active.closeRequested = true;
        back.textContent = refresh ? '正在提交，完成后返回阶段详情' : '提交完成后可切换阶段';
        return false;
      }
      if (!retainDraft(active)) active.frame.remove();
      active = undefined;
      initialized = false;
      panel.hidden = true;
      root.hidden = false;
      if (refresh) onClose?.();
      return true;
    }

    back.addEventListener('click', () => close());

    /** 失败时留在原卡重试，避免把仍未送达的附件连同视图一起销毁。 */
    function settle(current, success) {
      if (active !== current) return;
      window.clearTimeout?.(current.timer);
      current.busy = false;
      back.textContent = '返回阶段详情';
      if (success && current.closeRequested) close();
      current.closeRequested = false;
    }

    /** 父卡仅代理本次子会话，工具权限仍由服务端逐次校验。 */
    async function requestFor(current, method, params) {
      if (method === 'ui/message') return rawRequest(method, params);
      const original = current.snapshot;
      /** 继续通过父卡的受限转发入口执行，子卡不能指定其他会话。 */
      const invoke = () => {
        const args = { ...params?.arguments };
        // 原窗口可能继续持有首次初始化的凭据。只替换它自己的字段，不能让子卡指定任意会话。
        if (args.token && [current.initial.token, original.token].includes(args.token)) args.token = current.snapshot.token;
        if (args.editorId && [current.initial.editorSession, original.editorSession].includes(args.editorId)) {
          args.editorId = current.snapshot.editorSession;
        }
        return rawRequest('tools/call', { name: 'call_workshop_inline_review', arguments: {
          editorId: current.snapshot.editorSession, name: params?.name, arguments: args,
        } });
      };
      const result = await invoke();
      const ownRequest = params?.name === 'prepare_workshop_continuation'
        ? params.arguments?.editorId && [original.editorSession, current.initial.editorSession].includes(params.arguments.editorId)
        : params?.arguments?.token && [original.token, current.initial.token].includes(params.arguments.token);
      if (!result?.isError || !result.structuredContent?.inlineSessionMissing || active !== current
        || !original.reconnectKey || !current.reopen || current.submitted || !ownRequest) return result;
      if (current.snapshot === original) await reconnectReview(current);
      // 仅服务端明确未执行时重试一次。续作交接、超时和不确定结果绝不重放。
      return active === current && !current.submitted ? invoke() : result;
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
          if (!result?.isError && (value?.finalizedAt || ['APPROVED', 'REJECTED'].includes(value?.decision))) {
            current.submitted = true;
          }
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
      connect,
      /** 原窗口仍在时保留表单，重建视图时从本页恢复上次待审项。 */
      async reconnect(focus, open, busy) {
        const current = active;
        if (!current) {
          if (!focus?.reviewId || busy()) return false;
          return Boolean(await open(focus, { entryId: focus.reviewId, decision: 'PENDING', openable: true }));
        }
        if (!current.busy && !current.submitted && current.reopen && current.snapshot.reconnectKey) {
          try { await reconnectReview(current); }
          catch (error) {
            if (active !== current) return false;
            // 连接故障由刷新监听退避重试，换稿后保留旧窗口让用户处理未提交意见。
            if (/已变化|已失效|不属于|已替换/.test(error.message)) back.textContent = '审阅已变化，返回阶段详情';
            else throw error;
          }
        }
        return true;
      },
      /** 活动子卡可能有尚未提交的输入，后台刷新不能主动关闭它。 */
      get active() { return Boolean(active); },
      /** 刷新后只保留同一工坊仍可操作的送审版本。 */
      prune(entries) {
        const ids = new Set(entries.filter((row) => row.decision === 'PENDING' && row.openable).map((row) => row.id));
        for (const id of drafts.keys()) if (!ids.has(id)) discardDraft(id);
      },
      /** 阶段切换自身会加载新详情，避免再次刷新旧阶段覆盖导航结果。 */
      leave() { return close(false); },
      /** 挂载服务端校验过的完整卡片资源和同一轮审阅快照。 */
      open({ html, snapshot }, entryId, reopen) {
        if (active?.busy) throw new Error('正在提交审阅，请等待发送完成。');
        if (typeof html !== 'string' || !html.trim() || typeof snapshot?.editorSession !== 'string'
          || !snapshot.editorSession) throw new Error('审阅卡数据不完整，请刷新后重试。');
        if (active) active.frame.remove();
        // 先由服务端核对项目与待办，再用子会话身份判断能否恢复未提交的输入。
        const draft = drafts.get(entryId);
        if (draft && (draft.snapshot.editorSession === snapshot.editorSession || restoreReview(draft, snapshot))) {
          drafts.delete(entryId);
          draft.reopen = reopen;
          active = draft;
          initialized = true;
          draft.frame.hidden = panel.hidden = false;
          root.hidden = true;
          return;
        }
        if (draft) discardDraft(entryId);
        // 每轮使用独立窗口，旧卡排队中的消息不能作用于新审阅。
        const frame = document.createElement('iframe');
        frame.title = '工坊审阅卡';
        frame.setAttribute('sandbox', 'allow-scripts allow-downloads');
        frame.style.cssText = 'display:block;width:100%;height:75vh;min-height:560px;border:0';
        active = { snapshot, initial: snapshot, frame, entryId, reopen };
        initialized = false;
        frame.srcdoc = html;
        panel.append(frame);
        root.hidden = true;
        panel.hidden = false;
      },
    };
  };
})();
