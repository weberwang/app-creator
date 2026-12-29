/** 将评分挂在原审阅标题附近。独立容器避免参与原表单提交或修改审阅选择。 */
globalThis.workshopQualityActions = function showQuality(snapshot, rawRequest, deliveryFailed = false) {
  const existing = document.getElementById('workshop-review-quality');
  // 只接收父工坊已在同一稿件上重新核对的评分，不能通过消息替换审阅身份或决定。
  // 重连可能只转交 editorSession。此时继续绑定当前表单，不能用空快照覆盖正在监听的稿件。
  if (typeof window !== 'undefined' && snapshot?.historyId) {
    if (showQuality.receive) window.removeEventListener?.('message', showQuality.receive);
    showQuality.receive = event => {
      const { method, params, jsonrpc } = event.data ?? {};
      if (event.source !== window.parent || window.parent === window || jsonrpc !== '2.0' || method !== 'ui/notifications/workshop-score'
        || !snapshot?.historyId || snapshot.historyId !== params?.historyId || !params.quality?.items?.length
        || !params.qualityKey || params.qualityKey === snapshot.qualityKey) return;
      Object.assign(snapshot, { quality: params.quality, qualityKey: params.qualityKey, draftImprovement: params.draftImprovement });
      showQuality(snapshot, rawRequest);
    };
    window.addEventListener?.('message', showQuality.receive);
  }
  if (!snapshot?.quality?.items?.length) {
    if (snapshot?.decision || snapshot?.finalizedAt) existing?.remove();
    return;
  }
  // 工坊推送和本卡复评都经过这里，刷新方案分时保留试玩意见和勾选。
  globalThis.refreshStage5GrayboxScore?.(snapshot);
  const container = existing || document.createElement('section');
  if (!existing) {
    const heading = document.getElementById('title') || document.getElementById('entity-name') || document.querySelector('h1');
    container.id = 'workshop-review-quality';
    const anchor = heading?.closest('header') || heading;
    if (anchor) anchor.after(container);
    else (document.querySelector('main') || document.body).prepend(container);
  }
  /** 评分请求不经过审批、附件合并或续作登记，服务端核验当前令牌和评分版本。 */
  async function request(action, data) {
    const result = await rawRequest('tools/call', { name: 'workshop_quality_action',
      arguments: { token: snapshot.token, key: snapshot.qualityKey, action, ...data } });
    if (result?.isError || !result?.structuredContent) throw new Error(result?.content?.[0]?.text || '无法核对当前评分，请刷新工坊');
    return result.structuredContent;
  }
  /** 送达后即可停止本次改稿，不必等待新稿或下一次工坊刷新。 */
  function showPending(draftKey, failed = false) {
    snapshot.draftImprovement = { ...snapshot.draftImprovement, pendingKey: draftKey };
    showQuality(snapshot, rawRequest, failed);
  }
  globalThis.WorkshopQuality.render(container, snapshot.quality, {
    readOnly: !snapshot.token || !snapshot.qualityKey || Boolean(snapshot.finalizedAt)
      || Boolean(snapshot.decision && snapshot.decision !== 'PENDING'),
    draftImprovement: snapshot.draftImprovement,
    deliveryFailed,
    /** 图片只按当前快照中的资源摘要读取，禁止将文件路径或远程链接作为图源。 */
    async onCompare(assetId) {
      if (typeof assetId !== 'string' || !/^[A-Za-z0-9_-]+$/u.test(assetId)) throw new Error('设计图标识无效');
      const { dataUrl } = await request('compare', { assetId });
      if (typeof dataUrl !== 'string' || !/^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/u.test(dataUrl)) {
        throw new Error('设计图格式无效');
      }
      return dataUrl;
    },
    /** 收到真实写入结果后替换评分，不修改同页尚未提交的审阅表单。 */
    async onRate(data) {
      const key = snapshot.qualityKey;
      const saved = await request('rate', data);
      if (key !== snapshot.qualityKey) return;
      Object.assign(snapshot, saved);
      showQuality(snapshot, rawRequest);
    },
    /** 取消仅解除当前改稿请求，审阅表单和稿件决定保持原样。 */
    async onCancel(draftKey) {
      const saved = await request('cancel', { draftKey });
      if (snapshot.draftImprovement?.pendingKey !== draftKey) return;
      snapshot.draftImprovement = saved.draftImprovement;
      showQuality(snapshot, rawRequest);
    },
    /** 仅在用户点击后发送改进请求，等待改稿重新送审。 */
    async onOptimize({ target, items }) {
      const { message, draftKey } = await request('optimize', { target, ids: items.map(item => item.id) });
      try {
        const result = await rawRequest('ui/message', { role: 'user', content: [{ type: 'text', text: message }] });
        if (result?.isError || result?.error) throw new Error('改进请求发送失败，请重试');
      } catch (error) {
        // 请求已登记但未送达时，只撤销本次改稿，避免把后续正常送审误认成本轮新稿。
        if (draftKey) {
          try {
            await request('cancel', { draftKey });
          } catch {
            // 撤销也失败时原按钮即将被替换，错误提示需要随停止入口一起展示。
            showPending(draftKey, true);
          }
        }
        throw error;
      }
      if (draftKey) showPending(draftKey);
    },
  });
};
