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

  /** 返回详情、回退已签发的决定和清空本地输入各自独立，回退只由宿主发起预览。 */
  function navigation(back, reset, onPrevious) {
    const bar = node('nav', 'workshop-review-bar');
    bar.setAttribute('aria-label', '审阅导航');
    back.className = 'workshop-review-back';
    const where = node('span', 'workshop-review-location');
    const previous = node('button', 'workshop-review-previous', '上一步审阅');
    previous.setAttribute('aria-controls', 'workshop-reset-panel');
    const request = node('button', 'workshop-reset-draft', '重置草稿');
    const preview = node('div', 'workshop-draft-check');
    preview.setAttribute('role', 'group');
    preview.setAttribute('aria-label', '确认重置本次填写');
    const notice = node('span', '', '将清空这张卡尚未提交的填写和附件。已保存的决定和项目文件会保留。只通知 Codex 草稿已清空，不发送草稿内容。');
    const cancel = node('button', '', '取消');
    const confirm = node('button', 'workshop-confirm-draft', '确认重置草稿');
    preview.append(notice, cancel, confirm);
    back.before(bar);
    bar.append(back, previous, where, request, preview);
    let label;
    let busy = false;
    let generation = 0;
    let pending = false;
    let discarding = false;
    bar.hidden = previous.hidden = request.hidden = preview.hidden = true;

    /** 更换卡片、提交或取消时立即撤销旧草稿的确认入口。 */
    function cancelReset(focus = false) {
      preview.hidden = true;
      request.setAttribute('aria-expanded', 'false');
      if (focus) request.focus?.();
    }

    /** 有提交回执或交接在途时锁定重建，不得以清空输入重放操作。 */
    function setBusy(value) {
      busy = value;
      previous.disabled = confirm.disabled = request.disabled = busy;
      if (value) cancelReset();
    }

    /** 仅正在编辑、尚未签发决定的当前卡提供本地重置。 */
    function draft(available, discard = false) {
      // 原稿可能在重置确认打开期间失效，不能将旧确认转成永久放弃。
      if (discarding !== discard) cancelReset();
      discarding = discard;
      request.textContent = discard ? '放弃草稿' : '重置草稿';
      confirm.textContent = discard ? '确认放弃草稿' : '确认重置草稿';
      preview.setAttribute('aria-label', confirm.textContent);
      request.hidden = !available || !reset;
      if (request.hidden) cancelReset();
    }

    /** 原窗口只供核对时明确说明去向，避免误以为意见会随新稿提交。 */
    function status(text) {
      where.textContent = text;
      where.hidden = false;
      where.setAttribute('role', 'status');
    }

    /** 只展示服务端核对过的目标，换稿、只读查看及提交后撤掉入口。 */
    function setPrevious(target) {
      previous.hidden = !onPrevious || !target?.historyId;
      previous.title = previous.hidden ? '' : '回到「' + target.title + '」修改已确认内容';
      previous.setAttribute('aria-label', previous.hidden ? '上一步审阅' : '上一步审阅，' + previous.title);
    }

    previous.addEventListener('click', () => {
      if (busy || previous.hidden || bar.hidden) return;
      cancelReset();
      onPrevious();
    });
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
      draft, setBusy, setPrevious, status,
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
        setPrevious(context.previousReview);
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

  /** 入口独立于会被刷新替换的阶段详情，标签仅显示原审阅位置，不读取沙箱内的草稿。 */
  function draftShelf(panel, inspect) {
    const shelf = node('section', 'workshop-review-actions');
    shelf.setAttribute('aria-label', '本页未提交的草稿');
    shelf.hidden = true;
    panel.before(shelf);
    /** 只在存在未提交的原窗口时提示。再次打开当前审阅仍须先由服务端核对稿件。 */
    return function render(drafts, busy) {
      shelf.hidden = !drafts.length;
      // 隐藏时移除旧按钮及其窗口引用。
      if (shelf.hidden) return shelf.replaceChildren();
      const notice = node('span', 'workshop-review-location', '未提交的填写和附件仅留在本页，关闭工坊后将丢失。');
      notice.setAttribute('role', 'status');
      const buttons = drafts.map((draft, index) => {
        const label = draft.context?.location || draft.snapshot.title || '审阅';
        const button = node('button', 'workshop-view-draft', `查看${draft.stale ? '已失效的' : ''}草稿 ${index + 1} · ${label}`);
        button.disabled = Boolean(busy);
        button.addEventListener('click', () => inspect(draft));
        return button;
      });
      shelf.replaceChildren(notice, ...buttons);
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

  window.workshopReviewShell = { navigation, draftShelf, restoreFocus, editable, readOnly };
})();
