(() => {
  'use strict';

  /** 宿主只拼装自己的导航，不访问子卡的跨域表单、文本或附件。 */
  function node(tag, className, text) {
    const element = document.createElement(tag);
    element.className = className;
    if (text) element.textContent = text;
    if (tag === 'button') element.type = 'button';
    return element;
  }

  /** 原入口在返回刷新时会重建，用当前卡的归属和标题定位，避免靠旧 DOM 或全局滚动量猜位置。 */
  function restoreFocus(origin) {
    const root = document.getElementById('workshop-preview');
    if (!root || root.hidden) return;
    const buttons = [...(root.querySelectorAll?.('button') || [])];
    const trigger = origin && buttons.find((item) => !item.disabled && item.getAttribute('aria-label') === origin);
    const target = trigger || root.querySelector?.('[role="tab"][aria-selected="true"]:not([hidden])')
      || document.getElementById('workshop-preview-title');
    target?.focus?.({ preventScroll: true });
    target?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }

  /** 两种宿主复用同一栏。草稿仅重建本地输入，已签发的决定从阶段详情另走令牌预览和确认。 */
  function navigation(back, reset) {
    const bar = node('nav', 'workshop-review-bar');
    bar.setAttribute('aria-label', '审阅导航');
    back.className = 'workshop-review-back';
    const where = node('span', 'workshop-review-location');
    const request = node('button', 'workshop-reset-draft', '重置草稿');
    const preview = node('div', 'workshop-draft-check');
    preview.setAttribute('role', 'group');
    preview.setAttribute('aria-label', '确认重置本次填写');
    const notice = node('span', '', '将清空这张卡尚未提交的填写和附件。已保存的决定和项目文件会保留。');
    const cancel = node('button', '', '取消');
    const confirm = node('button', 'workshop-confirm-draft', '确认重置草稿');
    preview.append(notice, cancel, confirm);
    back.before(bar);
    bar.append(back, where, request, preview);
    let label;
    let busy = false;
    let generation = 0;
    let pending = false;
    bar.hidden = request.hidden = preview.hidden = true;

    /** 更换卡片、提交或取消时立即撤销旧草稿的确认入口。 */
    function cancelReset(focus = false) {
      preview.hidden = true;
      request.setAttribute('aria-expanded', 'false');
      if (focus) request.focus?.();
    }

    /** 有提交回执或交接在途时锁定重建，不得以清空输入重放操作。 */
    function setBusy(value) {
      busy = value;
      confirm.disabled = request.disabled = busy;
      if (value) cancelReset();
    }

    /** 仅正在编辑、尚未签发决定的当前卡提供本地重置。 */
    function draft(available) {
      request.hidden = !available || !reset;
      if (request.hidden) cancelReset();
    }

    request.addEventListener('click', () => {
      if (busy || request.hidden) return;
      if (!preview.hidden) return cancelReset(true);
      preview.hidden = false;
      request.setAttribute('aria-expanded', 'true');
      cancel.focus?.();
    });
    cancel.addEventListener('click', () => cancelReset(true));
    preview.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') cancelReset(true);
    });
    confirm.addEventListener('click', async () => {
      if (busy || pending || preview.hidden || request.hidden) return;
      const version = generation;
      pending = true;
      setBusy(true);
      try {
        await reset();
      } catch (error) {
        if (version === generation) where.textContent = error.message || '草稿未重置，请重试。';
      } finally {
        if (version === generation) {
          pending = false;
          setBusy(false);
        }
      }
    });

    return {
      draft, setBusy,
      /** 返回文案与实际入口对应，提交状态变化后也恢复同一目的地。 */
      get label() { return label || '返回阶段详情'; },
      /** 已连接同一稿件时直接恢复原窗口和导航，草稿只存在当前工作区。 */
      show(context = {}) {
        generation += 1;
        pending = false;
        label = context.back || '返回阶段详情';
        back.textContent = label;
        where.textContent = context.location || '';
        where.hidden = !where.textContent;
        bar.hidden = back.hidden = false;
        setBusy(false);
        draft(false);
        back.focus?.({ preventScroll: true });
        bar.scrollIntoView?.({ block: 'start', inline: 'nearest' });
      },
      /** 返回、切换阶段和切换项目均让旧稿的确认失效。 */
      hide() {
        generation += 1;
        bar.hidden = true;
        cancelReset();
      },
    };
  }

  /** 单状态草图仍允许选择参考。已办结、已撤销或未知决定都不能重建表单。 */
  function editable(snapshot) {
    return Boolean(snapshot && !snapshot.finalizedAt && (snapshot.decision == null || snapshot.decision === 'PENDING'
      || (snapshot.decision === 'NOT_REQUIRED' && Array.isArray(snapshot.sketches))));
  }

  /** 数值预览与建议只计算当前候选。未知工具按可能写入处理，避免重建已经保存的表单。 */
  function readOnly(name) {
    return typeof name === 'string' && (name.startsWith('read_') || name === 'preview_game_balance'
      || name === 'suggest_game_balance_model');
  }

  window.workshopReviewShell = { navigation, restoreFocus, editable, readOnly };
})();
