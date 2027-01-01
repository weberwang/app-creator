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

  /** 断线只由宿主错误或传输故障触发，业务校验失败仍在原操作处处理。 */
  function connectionLost(error) {
    return /连接暂不可用|连接(?:已)?(?:断开|中断)|通信中断|(?:connection|transport|channel) (?:is )?(?:closed|lost|reset)|disconnected|failed to fetch|networkerror|econnreset/iu.test(error?.message ?? error);
  }

  /** 每次外部事件最多读取一次版本。空闲不保留请求、轮询或延时任务。 */
  window.watchWorkshopRefresh = function watchWorkshopRefresh({ root, snapshot, projectPath, callTool, rawRequest, hasPendingOperation, queue, reconnect, current }) {
    const editorId = snapshot.editorSession;
    let revision = snapshot.refreshRevision;
    if (!Number.isSafeInteger(revision)) return;
    const status = document.getElementById('workshop-connection');
    const restartButton = document.getElementById('workshop-restart');
    const button = document.getElementById('workshop-reconnect');
    const command = document.getElementById('workshop-restart-command');
    const copy = document.getElementById('workshop-copy-restart');
    const restart = command.textContent || '';
    const terminal = restart.startsWith('& ') ? 'PowerShell' : '终端';
    let stopped = false, offline = false, manual = false;
    let reading, announced = 0, waiting, timer;

    /** 仅在用户成功发出改进请求后等待回写。无新消息时只检查内存序号，不读取项目或任何媒体。 */
    function scheduleScoreCheck() {
      window.clearTimeout?.(timer);
      if (!waiting || stopped || offline || document.hidden || !root.isConnected) return;
      if (Date.now() >= waiting.until) { waiting = undefined; return; }
      timer = window.setTimeout?.(async () => {
        await request(false, false, true);
        scheduleScoreCheck();
      }, 2000);
    }

    /** 重新发起时替换等待范围；超过十五分钟后仍可通过原有的前台事件或手动刷新收取。 */
    function waitForScore({ workItemPath, historyId, visualStage, target }) {
      waiting = { workItemPath, historyId, visualStage, target, until: Date.now() + 15 * 60 * 1000 };
      scheduleScoreCheck();
    }
    let interrupted, restartMessage, attempt = 0;

    /** 断线期间工具通道只负责回读，重启命令不依赖该通道。 */
    function allowsTool(name) {
      return !stopped && (!offline || name === 'read_workshop_refresh');
    }

    /** 按对象身份一次性放行本次点击。子卡即使构造完全相同的聊天正文也不能借用。 */
    function takeRestartMessage(params) {
      if (stopped || !offline || !restartMessage || params !== restartMessage) return false;
      restartMessage = undefined;
      return true;
    }

    /** 卡片载入时已取得命令，第一次断线就能在本机复制和执行。 */
    function disconnect(error, failedProbe = false) {
      if (stopped || !root.isConnected || (!failedProbe && (offline || !connectionLost(error)))) return;
      offline = true;
      window.workshopCardActions?.setDisconnected?.(true);
      // 尚有未结束的请求时，切换插件可能中断写入。
      if (hasPendingOperation?.()) {
        restartButton.hidden = command.hidden = copy.hidden = true;
        status.hidden = button.hidden = false;
        status.textContent = '工坊仍有操作未完成，当前输入已保留。请稍后点击「检查连接」并核对操作结果。';
        return;
      }
      restartButton.hidden = command.hidden = copy.hidden = !restart;
      const state = failedProbe ? '工坊仍未连接' : '工坊连接已中断';
      status.textContent = state + '，当前输入已保留。' + (restart
        ? `可让 Codex 在当前对话执行下方命令，或复制到本机 ${terminal} 运行。命令会切换工坊插件开关，完成后请点击「检查连接」。`
        : '请在 Codex 的「插件」设置中关闭再启用「App 制作工坊」，然后点击「检查连接」。');
      status.hidden = button.hidden = false;
    }

    /** 复制受限时保留可手选的完整命令，复制成功也不代表插件已经恢复。 */
    async function copyCommand() {
      if (stopped || !offline || !restart || copy.hidden || copy.disabled || button.disabled) return;
      const requested = attempt;
      copy.disabled = true;
      let message;
      try {
        await copyWorkshopText(restart);
        message = `命令已复制。请在本机 ${terminal} 运行，再点击「检查连接」。`;
      } catch {
        message = `请手动复制下方命令，在本机 ${terminal} 运行后点击「检查连接」。`;
      } finally { copy.disabled = false; }
      // 剪贴板授权可能跨过整轮重试，不覆盖新一轮的失败提示。
      if (requested === attempt && offline && !stopped && root.isConnected) status.textContent = message;
    }

    /** 检查通过或原卡退役后，不再保留可点击的重启入口。 */
    function hideRecovery() {
      restartButton.hidden = button.hidden = status.hidden = copy.hidden = command.hidden = true;
    }

    /** 旧卡退役或卸载后，迟到的结果不能刷新新窗口。 */
    function stop() {
      if (stopped) return;
      stopped = true;
      window.clearTimeout?.(timer);
      queue.take();
      document.removeEventListener('visibilitychange', activate);
      window.removeEventListener('focus', activate);
      window.removeEventListener('pagehide', stop);
      restartButton.removeEventListener('click', requestRestart);
      button.removeEventListener('click', checkConnection);
      copy.removeEventListener('click', copyCommand);
      hideRecovery();
    }

    /** 一次查询只消费当前版本。重新连接后按原工作项和代次恢复，绝不代交决定。 */
    async function check(probe, noticeOnly) {
      try {
        const workItemPath = current().current?.path;
        const update = await callTool('read_workshop_refresh', { editorId, revision, projectPath,
          ...(noticeOnly && { noticeOnly: true }), ...(workItemPath && { workItemPath }) });
        if (stopped || !root.isConnected) return stop();
        if (update.retired) {
          // 旧卡已经解除绑定，再点刷新也无法恢复，避免留下可点但无响应的按钮。
          stop();
          document.getElementById('workshop-refresh').disabled = true;
          status.textContent = '此工坊已失效，请切换到当前项目的最新工坊。';
          status.hidden = false;
          return;
        }
        if (!Number.isSafeInteger(update.revision) || update.revision < revision) throw new Error('工坊版本无法核对，请刷新。');
        if (offline && !probe) return;
        // 版本核验通过后才能按原路径换证，待换证或刷新完成再收起恢复提示。
        if (probe) offline = false;
        else hideRecovery();
        const changed = update.revision > revision;
        // 宿主重启会重建序号，单纯的恢复标记不能挤掉尚未成功打开的送审位置。
        const next = changed && !(update.reconnected && interrupted && !update.focusReviewId) ? update : interrupted;
        if (changed && waiting) {
          const score = update.qualityChange;
          // 同一工作项可连续复评或存在多批待办。一次中间分数或其他批次的结果不能结束等待。
          const matching = score && score.workItemPath === waiting.workItemPath
            && (score.historyId === waiting.historyId || (waiting.historyId && update.focusReviewId));
          const reached = matching && (!Number.isFinite(waiting.target)
            || (Number.isFinite(score.minimum) && score.minimum >= waiting.target));
          if (reached || (waiting.visualStage === 'V0' && update.workItemPath === waiting.workItemPath)) {
            waiting = undefined;
            window.clearTimeout?.(timer);
          } else if (matching) waiting.historyId = score.historyId;
        }
        // 仅评分回写可透过审阅表单刷新，重置、换稿和新送审仍按原有队列处理。
        if (changed && !manual && !interrupted && update.qualityChange && !update.focusReviewId
          && await queue.syncScore?.(update.qualityChange)) {
          revision = update.revision;
          return;
        }
        if (update.reconnected && !next?.focusReviewId && !interrupted) {
          const focus = current().reviewEntries.find(entry => entry.id === current().focusReviewId && entry.openable);
          if (await reconnect?.(focus && { reviewId: focus.id, workItemPath: focus.workItemPath })) {
            if (!offline) revision = update.revision;
            else if (probe) disconnect(null, true);
            return;
          }
        }
        // 读取详情失败后保留原定位，恢复时即使版本未变也能回到同一审阅。
        interrupted = next || (manual ? { stageChanged: true } : undefined);
        if (interrupted) await queue.notify(interrupted, manual);
        else await queue.flush();
        if (!offline) {
          interrupted = undefined;
          revision = update.revision;
        } else if (probe) disconnect(null, true);
      } catch (error) {
        if (stopped) return;
        if (probe || connectionLost(error)) disconnect(error, probe);
        else {
          status.hidden = false;
          status.textContent = '未能读取工坊更新，请点击「刷新」。';
        }
      }
    }

    /** 同时到达的焦点、可见性和点击共用一次读取。只为读取期间新到的、更高版本的送审补读一次。 */
    function request(force = false, probe = false, noticeOnly = false) {
      if (stopped || (!probe && (document.hidden || offline))) return;
      if (!root.isConnected) return stop();
      manual ||= force;
      if (reading) return reading;
      announced = 0;
      reading = check(probe, noticeOnly).finally(() => {
        reading = undefined;
        manual = false;
      });
      return reading;
    }

    /** 宿主转发的回执不能指定新路径或修改工作项，仅可提示本卡核对版本。 */
    function notice(receipt) {
      if (receipt.refreshEditorId !== editorId || !Number.isSafeInteger(receipt.refreshRevision)
        || receipt.refreshRevision <= revision || stopped || offline || document.hidden) return;
      if (!reading) return request();
      if (!announced) reading.then(() => {
        if (announced > revision) request();
        announced = 0;
      });
      announced = Math.max(announced, receipt.refreshRevision);
    }

    /** 断线期间切到终端或返回卡片都不自动访问断开的通道。 */
    function activate() { void request(); if (waiting) scheduleScoreCheck(); }

    /** 总览只发送载入时固定的本机命令，不传项目、表单、附件或审阅交接字段。 */
    async function requestRestart() {
      if (stopped || !offline || !restart || restartButton.hidden || restartButton.disabled
        || button.disabled || !root.isConnected || document.hidden) return;
      attempt += 1;
      restartButton.disabled = button.disabled = true;
      status.textContent = '正在向当前对话发送重启命令…';
      const text = `请在本机 ${terminal} 中执行以下 App 制作工坊重启命令一次。只切换当前用户的工坊插件开关，不调用工坊工具，不重新提交审阅。执行后告知命令结果，提醒我回原卡点击「检查连接」。\n${restart}`;
      restartMessage = { role: 'user', content: [{ type: 'text', text }] };
      try {
        // 宿主接收消息不代表命令已执行，不能立刻探测旧会话或自动补发。
        const result = await rawRequest('ui/message', restartMessage);
        if (stopped || !root.isConnected) return;
        if (result?.isError || result?.error) {
          status.textContent = `请求未被接收。请复制命令到本机 ${terminal} 运行，再点击「检查连接」。`;
          return;
        }
        if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error();
        status.textContent = '重启命令已发送到当前对话。请等 Codex 执行完毕，再点击「检查连接」。';
      } catch {
        if (stopped || !root.isConnected) return;
        status.textContent = '无法确认重启请求是否送达。请先核对当前对话，确认未执行后再复制命令运行。';
      } finally {
        restartMessage = undefined;
        restartButton.disabled = button.disabled = false;
      }
    }

    /** 只由用户在命令执行后发起核对，恢复原稿时不重放提交。 */
    async function checkConnection() {
      if (stopped || !offline || reading || button.disabled || !root.isConnected || document.hidden) return;
      attempt += 1;
      restartButton.disabled = button.disabled = true;
      try {
        status.textContent = '正在检查工坊连接和当前审阅…';
        await request(false, true);
        if (stopped || !root.isConnected) return stop();
        if (!offline) {
          window.workshopCardActions?.setDisconnected?.(false);
          hideRecovery();
        }
      } finally {
        restartButton.disabled = button.disabled = false;
      }
    }

    document.addEventListener('visibilitychange', activate);
    window.addEventListener('focus', activate);
    window.addEventListener('pagehide', stop, { once: true });
    restartButton.addEventListener('click', requestRestart);
    button.addEventListener('click', checkConnection);
    copy.addEventListener('click', copyCommand);
    activate();
    return { request, notice, waitForScore, disconnect, allowsTool, takeRestartMessage, blocked: () => stopped || offline };
  };

  /** 在当前工坊中承载一张已绑定的审阅卡，保留宿主与工具通信边界。 */
  window.mountWorkshopInlineReview = function mountWorkshopInlineReview({ root, projectPath, rawRequest, callTool, onClose, onSettled, onReviewed, onFailure, onPrevious, onDraftReset, onImproving, onScored }) {
    const panel = document.createElement('section');
    panel.hidden = true;
    panel.className = 'workshop-review-panel';
    panel.setAttribute('aria-label', '审阅卡');
    const back = document.createElement('button');
    back.type = 'button';
    back.textContent = '返回阶段详情';
    panel.append(back);
    root.after(panel);

    let active;
    let initialized = false;
    const drafts = new Map();
    const archived = new Set();
    const navigation = window.workshopReviewShell?.navigation(back, resetDraft, onPrevious && previousReview, rawRequest);
    const renderShelf = window.workshopReviewShell?.draftShelf(panel, inspectDraft);
    let nextContext;

    /** 只有父页开卡回执能指定前一项，子卡消息和只读草稿不能发起撤回。 */
    function previousReview() {
      if (!active || panel.inert || active.busy || active.reconnecting || active.pendingWrites || active.submitted
        || active.awaitingDelivery || active.delivered || active.stale || active.inspecting) return;
      const target = active.context?.previousReview;
      if (target?.historyId && target.workItemPath === active.snapshot.workItemPath) onPrevious(target);
    }

    /** 每个沙箱单独登记占用，换证、显式放弃和成功送达时只释放自己的标记。 */
    async function setEditing(current, editing) {
      const editorId = current.snapshot.editorSession;
      if (!current.snapshot.reconnectKey || !current.snapshot.token || Boolean(current.registered) === editing) return;
      try {
        current.registered = editing;
        current.draftId ??= Array.from(window.crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
        const result = await rawRequest('tools/call', { name: 'set_workshop_review_editing',
          arguments: { editorId, editing, draftId: current.draftId } });
        if (result?.isError) throw new Error();
      } catch {
        // 会话重启时不能丢弃本页输入，重新核验原稿后再登记。
        if (editing && current.registered && current.snapshot.editorSession === editorId) {
          current.registered = false;
          if (current === active) navigation?.status('未能同步编辑状态，草稿仍在本页。请勿同时在聊天中确认。');
        }
      }
    }

    /** 已落盘但尚未交接的附件也只有原窗口持有，发送失败时不得作为干净缓存驱逐。 */
    function protectedDraft(current) {
      return current.editing && !current.delivered && (!current.submitted || current.awaitingDelivery);
    }

    /** 隐藏草稿通过独立入口找回，失效与同名新稿不能共用一份缓存。 */
    function renderDrafts() {
      renderShelf?.([...archived, ...drafts.values()].filter(protectedDraft), panel.inert || active?.busy);
    }

    /** 查看旧窗口不重新发送初始化消息，也不允许跨过服务端的新稿核验。 */
    function inspectDraft(draft) {
      if (panel.inert || active?.busy || (!archived.has(draft) && drafts.get(draft.entryId) !== draft)) return;
      if (active) close(false);
      if (drafts.get(draft.entryId) === draft) drafts.delete(draft.entryId);
      archived.delete(draft);
      active = draft;
      initialized = draft.inspecting = true;
      draft.frame.hidden = panel.hidden = false;
      root.hidden = true;
      navigation?.show(draft.context);
      showInspection(draft);
      renderDrafts();
    }

    /** 保留原始窗口供核对和复制，明确放弃前不销毁填写与附件。 */
    function showInspection(draft) {
      navigation?.setPrevious();
      draft.frame.contentWindow.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/workshop-inspection' }, '*');
      navigation?.status(draft.stale ? '审阅已决定或已换版，旧草稿仅供查看，不能提交。'
        : '正在查看本页草稿。请从阶段详情打开原审阅，核对版本后继续编辑。');
      navigation?.draft(true, true);
    }

    /** 正式决定或换稿后不再占用当前待审项，原窗口仅能查看。 */
    function markStale(draft) {
      draft.stale = true;
      void setEditing(draft, false);
      if (active === draft) showInspection(draft);
    }

    /** 页面真正卸载时移除本窗口占用，浏览器临时冻结的页面仍保有草稿。 */
    window.addEventListener('pagehide', (event) => {
      if (event?.persisted) return;
      for (const draft of [...drafts.values(), ...archived, active]) if (draft) void setEditing(draft, false);
    });

    /** 本地操作成功后才通知宿主，绝不转发沙箱中的编辑消息、填写或附件。 */
    function resetDraft() {
      const current = active;
      if (!current || panel.inert || current.busy || !initialized || !current.editing) {
        throw new Error('当前卡片已更新，请返回阶段详情核对。');
      }
      const { frame, snapshot, entryId, reopen, context } = current;
      const discard = current.stale || current.inspecting;
      if (discard) {
        void setEditing(current, false);
        current.editing = false;
        initialized = false;
        if (!close()) return;
      } else {
        if (current.submitted || current.delivered || current.reconnecting || current.wrote || !frame.srcdoc) {
          throw new Error('当前卡片已更新，请返回阶段详情核对。');
        }
        void setEditing(current, false);
        mountFrame({ html: frame.srcdoc, snapshot }, entryId, reopen, context);
        frame.remove();
      }
      const workItemPath = snapshot.workItemPath && snapshot.workItemPath !== '@project' ? snapshot.workItemPath : context.workItemPath;
      return onDraftReset?.({ workItemPath, reviewId: context.reviewId, action: discard ? 'discard' : 'reset' });
    }

    /** 每次新稿或确认清空后都创建独立窗口，旧窗口消息无法作用于新稿。 */
    function mountFrame({ html, snapshot }, entryId, reopen, context) {
      const frame = document.createElement('iframe');
      frame.title = '工坊审阅卡';
      frame.allowFullscreen = true;
      frame.setAttribute('sandbox', 'allow-scripts allow-downloads');
      // 修复只指向父工坊打开的原始入口。缓存键、子卡请求参数及会话令牌均不参与定位。
      const repair = { projectPath: projectPath ?? snapshot.projectPath, workItemPath: snapshot.workItemPath ?? context.workItemPath,
        reviewId: context.reviewId, stage: context.stage ?? snapshot.stage, operation: '审阅卡交互' };
      active = { snapshot, initial: snapshot, frame, entryId, reopen, context, repair, failures: new Map() };
      initialized = false;
      frame.srcdoc = html;
      panel.append(frame);
      root.hidden = true;
      panel.hidden = false;
      navigation?.show(context, repair);
      renderDrafts();
    }

    /** 所有卡片共用服务端核验的送审身份，不能仅凭同名条目恢复输入。 */
    function restoreReview(current, next) {
      const previous = current.snapshot;
      if (current.stale || current.submitted || !next?.token || !next.editorSession || !previous.reconnectKey
        || previous.reconnectKey !== next.reconnectKey || previous.reviewVersion !== next.reviewVersion
        || !window.workshopReviewShell?.editable(next)) return false;
      if (previous.editorSession !== next.editorSession) void setEditing(current, false);
      current.snapshot = next;
      if (protectedDraft(current)) void setEditing(current, true);
      // 同一稿件的工程状态可变化，只同步新凭据和验收警示，保留子窗口中的意见与附件。
      current.frame.contentWindow.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/workshop-reconnected',
        params: { editorSession: next.editorSession, token: next.token, reviewVersion: next.reviewVersion,
          ...(next.stage === 'V4' && { deliveryWarning: next.deliveryWarning }) } }, '*');
      updateScore(current, previous, next);
      return true;
    }

    /** 同稿的评分可独立换版，恢复草稿时不重新挂载表单，也不把新稿分数套到旧稿。 */
    function updateScore(current, previous, next) {
      if (!next.historyId || previous.historyId !== next.historyId || next.qualityKey === previous.qualityKey || !next.quality) return;
      current.snapshot = next;
      current.frame.contentWindow.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/workshop-score',
        params: { historyId: next.historyId, qualityKey: next.qualityKey, quality: next.quality,
          draftImprovement: next.draftImprovement } }, '*');
    }

    /** 同一编辑器也可能已发布新稿，不能只凭会话编号沿用草稿或已失效的按钮。 */
    function canResume(draft, snapshot) {
      if (!window.workshopReviewShell?.editable(snapshot) || (protectedDraft(draft) && !snapshot.reconnectKey)
        || draft.snapshot.reviewVersion !== snapshot.reviewVersion
        || draft.snapshot.reconnectKey !== snapshot.reconnectKey) return false;
      if (draft.snapshot.editorSession === snapshot.editorSession && draft.snapshot.token === snapshot.token
        && (snapshot.stage !== 'V4' || draft.snapshot.deliveryWarning === snapshot.deliveryWarning)) {
        updateScore(draft, draft.snapshot, snapshot);
        return true;
      }
      return restoreReview(draft, snapshot);
    }

    /** 并发读取和自动重连共用一次恢复。旧请求返回时不得覆盖已经切换的卡片。 */
    async function reconnectReview(current) {
      if (!current.reconnecting) {
        current.reconnecting = current.reopen().then(({ snapshot, previousReview }) => {
          if (active !== current || !restoreReview(current, snapshot)) {
            if (active === current && protectedDraft(current)) markStale(current);
            throw new Error('审阅版本已变化，请返回阶段详情核对新稿。');
          }
          current.context.previousReview = previousReview;
          navigation?.setPrevious(previousReview);
        }).finally(() => { current.reconnecting = null; });
      }
      return current.reconnecting;
    }

    /** 总览不会展开扫描所有模块。按需打开的记录先核对工作项轮次，重进时还要核对服务端稿件。 */
    function moduleScope(item) {
      if (item?.stageId !== 'scene-production' || !item.projectId || !item.path || !item.reviewRound
        || item.staleStageIds?.length || ['PASSED', 'COMPLETE'].includes(item.state)) return;
      return JSON.stringify([item.projectId, item.path, item.reviewRound, item.visualStage]);
    }

    /** 容量限制只适用于未编辑的预览。已编辑的原窗口是本页草稿和附件的唯一副本。 */
    function retainDraft(current) {
      if (!initialized || (!current.entryId && !protectedDraft(current)) || (current.submitted && !current.awaitingDelivery) || current.delivered
        || !window.workshopReviewShell?.editable(current.snapshot)) return false;
      // 缓存草稿时停止仍在后台播放的音视频。
      current.frame.contentWindow?.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/workshop-hidden' }, '*');
      current.frame.hidden = true;
      if (current.inspecting && !current.stale) {
        current.frame.contentWindow.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/workshop-inspection',
          params: { ended: true } }, '*');
      }
      current.inspecting = false;
      if (current.stale || !current.entryId) {
        if (!protectedDraft(current)) return false;
        archived.add(current);
        return true;
      }
      drafts.set(current.entryId, current);
      const previews = [...drafts.values()].filter((draft) => !protectedDraft(draft));
      if (previews.length > 3) retireDraft(previews[0].entryId);
      return true;
    }

    /** 未填写的旧预览可直接清理，已填写的旧稿转入仅供查看的独立列表。 */
    function retireDraft(id) {
      const draft = drafts.get(id);
      drafts.delete(id);
      if (protectedDraft(draft)) {
        markStale(draft);
        archived.add(draft);
      } else draft.frame.remove();
    }

    /** 离开时解除当前通信绑定，已提交或无法重新校验的文档直接清除。 */
    function close(refresh = true) {
      if (!active) return true;
      if (panel.inert) return false;
      // 提交与发送之间还有附件编码等异步步骤，此时销毁子卡会丢失唯一一份输入。
      if (active.busy) {
        if (refresh) active.closeRequested = true;
        back.textContent = refresh ? '正在提交，完成后返回阶段详情' : '提交完成后可切换阶段';
        return false;
      }
      const origin = active.context?.origin;
      if (active.viewing) setViewing(active, false);
      if (!retainDraft(active)) {
        void setEditing(active, false);
        active.frame.remove();
      }
      navigation?.hide();
      active = undefined;
      initialized = false;
      panel.hidden = true;
      root.hidden = false;
      renderDrafts();
      if (refresh) onClose?.(origin);
      return true;
    }

    back.addEventListener('click', () => close());

    /** 失败时留在原卡重试，避免把仍未送达的附件连同视图一起销毁。 */
    function settle(current, success) {
      if (active !== current) return;
      window.clearTimeout?.(current.timer);
      current.busy = false;
      navigation?.setBusy(false);
      if (current.submitted || current.awaitingDelivery || current.delivered) navigation?.setPrevious();
      if (current.stale) showInspection(current);
      renderDrafts();
      back.textContent = navigation?.label || '返回阶段详情';
      if (success && current.closeRequested) close();
      current.closeRequested = false;
    }

    /** 父卡仅代理本次子会话，工具权限仍由服务端逐次校验。 */
    async function requestFor(current, method, params, onTimeout) {
      if (method === 'ui/message') return rawRequest(method, params, onTimeout);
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

    /** 仅扩展当前沙箱的边界，原图、图解和草稿都不跨窗口传递。 */
    function setViewing(current, viewing) {
      if (Boolean(current.viewing) === viewing) return;
      current.viewing = viewing;
      current.frame.classList.toggle('workshop-view-expanded', viewing);
      window.workshopViewer?.expandHost(viewing);
    }

    /** 只转发当前子卡请求，业务调用绑定后台创建的审阅会话。 */
    window.addEventListener('message', async (event) => {
      const current = active;
      if (!current || event.source !== current.frame.contentWindow || event.data?.jsonrpc !== '2.0') return;
      const { id, method, params } = event.data;
      if (method === 'ui/notifications/workshop-viewer' && initialized && typeof params?.open === 'boolean') {
        if (!panel.inert || !params.open) setViewing(current, params.open);
        return;
      }
      if (current.stale || current.inspecting) {
        // 查看旧稿时即使子页仍显示提交按钮，也不能继续使用旧凭据或直接交接附件。
        if (id !== undefined && method) current.frame.contentWindow.postMessage({ jsonrpc: '2.0', id,
          error: { code: -32603, message: '草稿仅供查看，请返回阶段详情核对当前审阅。' } }, '*');
        return;
      }
      if (method === 'ui/notifications/workshop-repair') {
        // 子卡只回传故障编号，不能指定修复范围、消息正文或代替用户发送。
        const fault = current.failures.get(params?.id);
        if (initialized && !panel.inert && !current.busy && fault && !current.repair.sending) {
          if (current.repair.requestId !== params.id) navigation?.clearRepair();
          Object.assign(current.repair, fault, { requestId: params.id });
          navigation?.openRepair();
        }
        return;
      }
      if (method === 'ui/notifications/workshop-editing') {
        if (!initialized || current.submitted || !window.workshopReviewShell?.editable(current.snapshot)) return;
        if (!current.wrote) navigation?.draft(true);
        current.editing = true;
        current.delivered = false;
        void setEditing(current, true);
        return;
      }
      if (method === 'ui/notifications/initialized') {
        if (!initialized) {
          initialized = true;
          current.frame.contentWindow.postMessage({ jsonrpc: '2.0', method: 'ui/notifications/tool-result',
            params: { structuredContent: current.snapshot } }, '*');
          onSettled?.();
        }
        return;
      }
      if (id === undefined || !method) return;
      // 父卡专用操作不能由子卡发起，也不能把被拒绝的请求误记为已写入而锁死草稿。
      if (method === 'tools/call' && ['preview_workshop_item_deletion', 'apply_workshop_item_deletion', 'review_workshop_cleanup',
        'prepare_workshop_draft_reset', 'begin_workshop_continuation_delivery',
        'finish_workshop_continuation_delivery', 'reconcile_workshop_continuation_delivery'].includes(params?.name)) {
        current.frame.contentWindow.postMessage({ jsonrpc: '2.0', id,
          error: { code: -32603, message: params.name.endsWith('_deletion') || params.name === 'review_workshop_cleanup'
            ? '请从阶段 5 总览管理工作项。' : '卡内续作由工坊统一发送' } }, '*');
        return;
      }
      const submitting = method === 'tools/call' && typeof params?.name === 'string' && (params.name.startsWith('submit_')
        || params.name === 'read_project_review_submission' || params.name === 'read_stage5_submission'
        || params.name === 'prepare_workshop_continuation');
      // 评分交接不是审阅提交。只接受本次服务端生成的改进正文，不清除表单或已附加材料。
      const improving = method === 'ui/message' && current.improvement && current.improvement === params?.content?.[0]?.text;
      const scoring = method === 'tools/call' && params?.name === 'workshop_quality_action';
      const sending = method === 'workshop/deliver' || (method === 'ui/message' && !improving);
      const writing = method === 'tools/call' && !window.workshopReviewShell?.readOnly(params?.name);
      // 等待确认期间保留原窗口及附件，同时拒绝已排队的写入，防止与回退确认交错。
      if (panel.inert && (writing || submitting || sending || improving)) {
        current.frame.contentWindow.postMessage({ jsonrpc: '2.0', id,
          error: { code: -32603, message: '请先完成或取消回退。' } }, '*');
        return;
      }
      if (writing) {
        current.pendingWrites = (current.pendingWrites || 0) + 1;
        if (!scoring) {
          current.wrote = true;
          navigation?.draft(false);
        }
      }
      if (submitting || sending) {
        window.clearTimeout?.(current.timer);
        current.busy = true;
        renderDrafts();
        navigation?.setBusy(true);
        // 写入即使超时也可能已经落盘。此后不可依据开卡时的快照清空或重建。
        current.wrote = true;
        navigation?.draft(false);
        current.delivered = false;
        current.editing = true;
      }
      const operation = sending ? '交接审阅结果' : submitting ? '提交审阅' : writing ? '保存修改' : '读取审阅卡';
      // 工具名用于区分同卡的读写入口，不读取子卡实参。未注册名称不能作为诊断信息外发。
      const tool = method === 'tools/call' && typeof params?.name === 'string' ? params.name.slice(0, 96) : method;
      /** 只有原会话的真实失败才能在子卡提供入口，错误原文不进入修复表单。 */
      function recordFailure(error) {
        if (!initialized || active !== current || current.stale || current.inspecting || !navigation
          || window.workshopCardClient?.localHost || !Number.isSafeInteger(id)) return;
        // 并行读取可能在用户点修复之前失败。按回执隔离，不让后台错误替换按钮对应的原因。
        if (current.failures.size >= 64) current.failures.delete(current.failures.keys().next().value);
        const fault = window.workshopReviewShell.repairIncident(current.repair, operation, tool, error, current.snapshot);
        // 仅记录父窗口亲自见到的状态，未见回执不等于写入失败。
        fault.diagnostic.state.submissionObserved = Boolean(current.submitted);
        fault.diagnostic.state.awaitingDelivery = Boolean(current.awaitingDelivery);
        current.failures.set(id, fault);
        return true;
      }
      try {
        let result;
        // 子卡没有总览读取权限。只按父卡已绑定的项目和模块回读 V0，不能透传子卡提供的路径。
        const v0Feedback = current.snapshot.kind === 'requirement-exploration' && current.snapshot.stage === 'V0'
          && !current.submitted && window.workshopCardClient?.localHost === false && typeof callTool === 'function';
        if (method === 'ui/initialize') {
          result = { protocolVersion: '2026-01-26', hostCapabilities: { workshopDelivery: true, ...(v0Feedback && { workshopV0Feedback: true }) },
            hostInfo: { name: 'Codex', version: '1.0' } };
        } else if (method === 'workshop/v0-context' && initialized && v0Feedback) {
          const { projectPath, workItemPath } = current.snapshot;
          const fresh = await callTool('read_app_workshop_stage', { projectPath, workItemPath, stageId: 'scene-production', visualStage: 'V0' });
          if (active !== current || current.stale || current.submitted || current.inspecting || panel.inert
            || fresh.workItemPath !== workItemPath) throw new Error('当前 V0 审阅已变化，请刷新工坊。');
          result = { stageId: fresh.stageId, visualStage: fresh.visualStage, workItemPath, requirementExploration: fresh.requirementExploration };
        } else if (method === 'tools/call') {
          result = await requestFor(current, method, params);
          if (result?.isError && protectedDraft(current) && (result.structuredContent?.stale
            || /(?:审阅|工作项|稿件|当前版本|送审)[^。]{0,24}已(?:决定|换版|变化|被替换|过期|重置|失效)/u.test(result.content?.[0]?.text))) markStale(current);
        } else if (method === 'workshop/deliver') {
          // 先收到完整消息，再由父卡持有发送凭据直到结算，不依赖子卡继续应答。
          result = await window.workshopCardClient.deliver(requestFor.bind(null, current), params);
        } else if (method === 'ui/open-link') {
          if (typeof params?.url !== 'string' || !publicReference(params.url)) throw new Error('只能打开公开参考链接');
          result = await rawRequest(method, params);
        } else if (method === 'ui/message') {
          result = await rawRequest(method, params);
        } else throw new Error('当前操作不可用');
        const failed = result?.isError || result?.error;
        const workshopRepair = failed && recordFailure(result.error || result);
        // 请求正常返回也可能只是待审状态或交接中，不能据此清除同一问题的求助历史。
        const receipt = result?.structuredContent;
        const finalized = receipt?.finalizedAt || ['APPROVED', 'REJECTED', 'ROUTES_SELECTED'].includes(receipt?.decision);
        const confirmed = submitting ? (finalized || receipt?.workshopContinuation || receipt?.handoff?.workshopContinuation
          || receipt?.feedbackOnly || (tool === 'prepare_workshop_continuation' && receipt?.requestId))
          : method === 'workshop/deliver' ? ['waiting', 'running', 'review-ready', 'opened', 'completed'].includes(result?.state?.status)
          : method === 'tools/call' ? receipt : result;
        if (!failed && active === current && confirmed) {
          window.workshopReviewShell.operationRecovered(current.repair, operation, tool);
          // 成功提交或交接后，即使旧按钮的点击事件已排队，也不能再打开过期的故障说明。
          for (const [key, fault] of current.failures) {
            if (fault.operation === operation && fault.incident.name === tool) current.failures.delete(key);
          }
          if (current.repair.operation === operation && current.repair.incident?.name === tool) {
            current.repair.notice = '';
            navigation?.clearRepair();
          }
        }
        if (active === current && !result?.isError && !result?.error) {
          const value = result?.structuredContent;
          if (scoring && value?.message) {
            current.improvement = value.message;
            current.goal = params.arguments?.target;
          }
          if (scoring && value?.quality && value.qualityKey) {
            Object.assign(current.snapshot, { quality: value.quality, qualityKey: value.qualityKey });
            onScored?.(current.snapshot);
          }
          if (improving) {
            current.improvement = undefined;
            onImproving?.({ workItemPath: current.snapshot.workItemPath, historyId: current.snapshot.historyId, target: current.goal });
          }
        }
        if (active === current) current.frame.contentWindow.postMessage({ jsonrpc: '2.0', id, result,
          ...(workshopRepair && { workshopRepair }) }, '*');
        if (sending) {
          // 决定落盘常早于附件和消息送达。交接成功后才消费积压通知，发送失败仍允许原卡重试。
          const delivered = !result?.error && !result?.isError && (method !== 'workshop/deliver' || Boolean(result?.state));
          // 普通对话消息也会经过此处，只有真实的审阅交接才需要定位下一项。
          const reviewed = current.submitted || current.awaitingDelivery;
          // 补充讨论不代表另一栏已经送达。只用信封上的布尔值保护草稿，不转发该标记或读取表单。
          const keepDraft = v0Feedback && method === 'ui/message' && event.data.keepDraft === true;
          current.delivered = delivered && !keepDraft;
          if (current.delivered) {
            current.awaitingDelivery = false;
            void setEditing(current, false);
          }
          settle(current, delivered);
          if (current.delivered && active === current) {
            onSettled?.();
            onReviewed?.(reviewed ? current.context?.reviewId : undefined);
          }
        }
        if (submitting) {
          const value = result?.structuredContent;
          if (!failed && finalized) {
            current.submitted = true;
          }
          if (!result?.isError && (value?.workshopContinuation || value?.handoff?.workshopContinuation || value?.feedbackOnly
            || (params.name === 'prepare_workshop_continuation' && value?.requestId)
            || params?.arguments?.action === 'approve_entity_deletion')) {
            // 子卡若未能组装消息，解除等待并保留原卡，不自动重发。
            current.awaitingDelivery = true;
            current.timer = window.setTimeout?.(() => settle(current, false), 30000);
          } else {
            // 无需发送交接消息的终态决定可直接刷新。发送失败和附件准备期间保留原卡。
            current.reviewFinished = current.submitted && !result?.isError && !current.awaitingDelivery;
            if (current.reviewFinished) void setEditing(current, false);
            settle(current, !result?.isError);
            if (current.reviewFinished && active === current) onReviewed?.(current.context?.reviewId);
          }
        }
      } catch (error) {
        const workshopRepair = recordFailure(error);
        onFailure?.(error);
        if (submitting || sending) settle(current, false);
        if (active === current) current.frame.contentWindow.postMessage({ jsonrpc: '2.0', id, ...(workshopRepair && { workshopRepair }),
          error: { code: -32603, message: error.message || '操作失败' } }, '*');
      } finally {
        if (writing) current.pendingWrites -= 1;
      }
    });

    return {
      /** 取消预览时原地解锁，不销毁当前审阅的草稿或重发初始化消息。 */
      suspend(value) {
        panel.inert = value;
        renderDrafts();
      },
      /** 导航归属来自父页，未成功开卡时不会影响当前视图。 */
      prepare(context, owner) {
        nextContext = owner ? { ...context, moduleScope: moduleScope(owner) } : context;
      },
      /** 原窗口仍在时保留表单，重建视图时从本页恢复上次待审项。 */
      async reconnect(focus, open, busy) {
        const current = active;
        if (!current) {
          if (!focus?.reviewId || busy()) return false;
          return Boolean(await open(focus, { entryId: focus.reviewId, decision: 'PENDING', openable: true }));
        }
        if (!current.busy && !current.submitted && !current.inspecting && !current.stale && current.reopen && current.snapshot.reconnectKey) {
          try { await reconnectReview(current); }
          catch (error) {
            if (active !== current) return false;
            // 连接故障待网络或窗口恢复时重试，换稿后保留旧窗口让用户处理未提交意见。
            if (/已变化|已失效|不属于|已替换|已决定|已重置/.test(error.message)) {
              back.textContent = '审阅已变化，返回阶段详情';
              if (protectedDraft(current)) markStale(current);
            } else throw error;
          }
        }
        return true;
      },
      /** 只对同一待审稿重新核对评分和凭据，保留已打开的 iframe 与其中的草稿。 */
      async syncScore(change) {
        const current = active;
        if (!initialized || !current?.reopen || current.busy || current.submitted || current.stale || current.inspecting
          || current.pendingWrites || !change.historyId || change.historyId !== current.snapshot.historyId
          || change.workItemPath !== current.snapshot.workItemPath) return false;
        if (change.qualityKey !== current.snapshot.qualityKey) await reconnectReview(current);
        if (current !== active) return false;
        onScored?.(current.snapshot);
        return true;
      },
      /** 正在编辑时保留原卡；新送审可接替尚未操作的卡片，普通文件变更只在交接成功后切换。 */
      blocksRefresh(update) {
        if (!active) return false;
        if (active.busy) return true;
        if (active.delivered || (active.reviewFinished && update?.reviewed)
          || (update?.focusReviewId && initialized && !active.editing)) return false;
        const change = update?.reviewChange;
        if (change && change.workItemPath === active.snapshot.workItemPath && change.reviewVersion === active.snapshot.reviewVersion) {
          // 聊天只关闭同一轮未改动的旧预览。占用通知与签署交错时保留输入供查看，禁止旧稿再次提交。
          if (protectedDraft(active)) {
            if (!active.stale) markStale(active);
            return true;
          }
          if (initialized && !active.editing) return false;
        }
        if (update?.focusReviewId) back.textContent = '有新审阅，返回查看';
        if (update && protectedDraft(active) && !active.stale && !active.inspecting) {
          navigation?.status('工坊有更新。填写和附件已保留在本页，请返回阶段详情核对后继续。');
        }
        return true;
      },
      /** 卡片可见性和是否允许自动刷新分别判断。 */
      get active() { return Boolean(active); },
      /** 刷新后只保留同一工坊仍可操作的送审版本。 */
      prune(entries, workItems = []) {
        const ids = new Set(entries.filter((row) => row.decision === 'PENDING' && row.openable).map((row) => row.id));
        for (const [id, draft] of drafts) {
          const scope = draft.context?.moduleScope;
          if (scope ? !workItems.some((item) => moduleScope(item) === scope) : !ids.has(id)) retireDraft(id);
        }
        renderDrafts();
      },
      /** 阶段切换自身会加载新详情，避免再次刷新旧阶段覆盖导航结果。 */
      leave() { return close(false); },
      /** 挂载服务端校验过的完整卡片资源和同一轮审阅快照。 */
      open({ html, snapshot, previousReview }, entryId, reopen) {
        if (active?.busy) throw new Error('正在提交审阅，请等待发送完成。');
        // 先保存父卡打开的原始入口标识，模块缓存键还会拼入轮次，不可作为通知的审阅标识。
        const context = { ...nextContext, previousReview, reviewId: entryId };
        nextContext = undefined;
        back.textContent = context?.back || '返回阶段详情';
        if (typeof html !== 'string' || !html.trim() || typeof snapshot?.editorSession !== 'string'
          || !snapshot.editorSession) throw new Error('审阅卡数据不完整，请刷新后重试。');
        if (active) close(false);
        // 先由服务端核对项目与待办，再用子会话身份判断能否恢复未提交的输入。
        if (context?.moduleScope) entryId = JSON.stringify([context.moduleScope, entryId]);
        const draft = drafts.get(entryId);
        if (draft && canResume(draft, snapshot)) {
          drafts.delete(entryId);
          draft.reopen = reopen;
          draft.context = context;
          active = draft;
          initialized = true;
          draft.frame.hidden = panel.hidden = false;
          root.hidden = true;
          navigation?.show(context, draft.repair);
          navigation?.draft(draft.editing && !draft.wrote);
          if (protectedDraft(draft)) void setEditing(draft, true);
          renderDrafts();
          return;
        }
        if (draft) retireDraft(entryId);
        mountFrame({ html, snapshot }, entryId, reopen, context);
      },
    };
  };
})();
