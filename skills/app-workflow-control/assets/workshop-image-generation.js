/** 生图回填只提供候选查看。V2.1 正式交稿后在整批设计卡上确认。 */
function mountWorkshopImageGeneration({ container, data, callTool, projectPath, sendMessage }) {
  let state = data;
  let disposed = false;
  let busy = false;
  let polling = false;
  const handoffs = new Map();
  const delivered = new Set();
  const labels = { pending: '生成中', completed: '待审阅', failed: '生成失败', stale: '候选已过期' };

  /** 界面只通过文本节点输出项目和工具返回的数据。 */
  function element(tag, text = '') {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    return node;
  }

  /** 阶段、工作项和视觉版本共同决定读取和请求的作用范围。 */
  function targetArgs() {
    return { projectPath, workItemPath: state.workItemPath, stageId: state.stageId,
      ...(state.visualStage && { visualStage: state.visualStage }) };
  }

  /** 只接受当前范围和不早于已显示修订的响应。 */
  function update(next) {
    if (!next || next.workItemPath !== state.workItemPath || next.stageId !== state.stageId
      || next.visualStage !== state.visualStage || !Array.isArray(next.targets)
      || !Number.isSafeInteger(next.revision) || next.revision < state.revision) return;
    // 状态无变化时避免重建节点，保留当前操作焦点。
    if (next.revision === state.revision && next.targets.length === state.targets.length && next.targets.every((target, index) => {
      const previous = state.targets[index];
      return target.id === previous.id && target.output?.path === previous.output?.path
        && target.request?.status === previous.request?.status;
    })) return;
    state = next;
    render();
  }

  /** 异步回填由原阶段范围查询，切走后响应不得更新已卸载界面。 */
  async function poll() {
    if (disposed || polling || busy || !state.targets.some((item) => item.request?.status === 'pending')) return;
    polling = true;
    try {
      const response = await callTool('read_workshop_images', targetArgs());
      if (!disposed) update(response?.imageGeneration);
    } catch {
      // 临时读取失败保留旧候选和待生成状态，下次轮询继续。
    } finally {
      polling = false;
    }
  }

  /** 创建图片请求后交给当前聊天；独立面板保留可复制的原始请求。 */
  async function generate(target) {
    if (busy || disposed) return;
    busy = true;
    render();
    try {
      const response = await callTool('request_workshop_image', {
        ...targetArgs(), targetId: target.id, revision: state.revision,
      });
      const request = response?.imageGeneration?.targets?.find((item) => item.id === target.id)?.request;
      const message = response?.message || request?.message;
      if (typeof message === 'string' && message) {
        handoffs.set(request?.id || target.id, message);
        if (typeof sendMessage === 'function') {
          try {
            await sendMessage(message);
            if (request?.id) delivered.add(request.id);
            handoffs.delete(request?.id || target.id);
          } catch {
            // 宿主未接收时保留可复制消息，避免丢失已登记的请求。
          }
        }
      }
      if (!disposed) update(response?.imageGeneration);
    } catch (error) {
      if (!disposed) handoffs.set(`error:${target.id}`, workshopCardDetail(error.message) || '请求失败，请重试。');
    } finally {
      busy = false;
      if (!disposed) render();
    }
  }

  /** 旧图片一直留在原条目，待新候选实际返回后才更新。 */
  function render() {
    if (disposed) return;
    container.replaceChildren();
    container.append(element('h3', '生成图片'));
    for (const target of state.targets) {
      const card = element('article');
      card.className = 'workshop-output';
      card.append(element('h3', target.label || target.id));
      const preview = target.output?.preview;
      if (typeof preview === 'string' && /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/u.test(preview)) {
        const image = element('img');
        image.src = preview;
        image.alt = `${target.label || target.id} 当前候选`;
        image.style.maxWidth = '100%';
        image.style.maxHeight = '360px';
        image.style.objectFit = 'contain';
        card.append(image);
      }
      if (target.request?.status) {
        const generated = target.productionStep && target.request.status === 'completed';
        const label = target.productionStep === 'master' ? '已生成，正式交稿后待确认' : '已生成';
        card.append(element('p', generated ? label : labels[target.request.status] || '状态待核对'));
      }
      if (workshopCardDetail(target.request?.detail)) {
        const note = element('div', target.request.detail);
        window.workshopReviewVisual?.compact(note, '查看生成说明');
        card.append(note);
      }
      const message = handoffs.get(target.request?.id) || (target.request?.status === 'pending' && target.request?.message);
      if (message && !delivered.has(target.request?.id)) {
        const copy = element('button', '复制生成请求');
        copy.type = 'button';
        copy.setAttribute('data-workshop-preview-control', '');
        copy.addEventListener('click', () => { void copyWorkshopText(message).then(() => {
          handoffs.set(`copy:${target.id}`, '请求已复制。');
          if (!disposed) render();
        }, () => {
          handoffs.set(`copy:${target.id}`, '剪贴板不可用，请启用剪贴板权限后重试。');
          if (!disposed) render();
        }); });
        card.append(copy);
      }
      if (handoffs.has(`copy:${target.id}`)) card.append(element('p', handoffs.get(`copy:${target.id}`)));
      const error = handoffs.get(`error:${target.id}`);
      if (error) card.append(element('p', error));
      const retry = target.output || ['failed', 'stale'].includes(target.request?.status);
      const button = element('button', retry ? '重新生成' : '生成图片');
      button.type = 'button';
      button.setAttribute('data-workshop-preview-control', '');
      button.disabled = busy || target.request?.status === 'pending';
      button.addEventListener('click', () => { handoffs.delete(`error:${target.id}`); void generate(target); });
      card.append(button);
      container.append(card);
    }
  }

  /** 工作区面板卸载时停止轮询，不让旧请求继续读取其他项目。 */
  function dispose() {
    disposed = true;
    window.clearInterval(timer);
  }

  render();
  const timer = window.setInterval(() => {
    if (container.isConnected === false) dispose();
    else void poll();
  }, 3000);
  return dispose;
}
