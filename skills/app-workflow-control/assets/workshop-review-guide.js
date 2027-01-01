(() => {
  'use strict';

  // 每个审阅窗口只有一个提交区。投递状态会在表单停止重绘后继续更新。
  let current;
  let delivery;
  let disconnected = false;

  /** 正常确认后说明交接目标，不根据用户点击推定其他审阅也已完成。 */
  const goals = {
    'module-plan': ['核对模块规则、数据和验收条件', '方案确认齐全后准备 V2 设计与生产'],
    'formal-design': ['核对本批设计稿和状态差异', '按确认稿拆解生产任务'],
    'runtime-acceptance': ['先实际体验关键流程，再对照定稿检查结果', '核对本批验收范围与剩余工作'],
    'global-style-sketches': ['比较三张草图并核对选中的方向', '以选定画风制作专项设定集'],
    'global-art-boards': ['逐项核对专项设定', '按已确认的设定继续制作'],
    'global-ui-standards': ['对照已选 UI 原图逐组核对公共规范', '整批确认后将规范用于合成稿与后续界面'],
    'global-character-design': ['核对本次确需提前制作的角色造型', '将确认的造型用于完整画面合成'],
    'global-visual-baseline': ['核对完整画面的画风、界面和整体效果', '以确认结果约束后续模块设计'],
    'loading-design': ['逐图核对加载画面与 Toast 提示', '整批确认后交给 Codex 继续处理'],
    'asset-review': ['核对本批资产的外观和用途', '交给 Codex 核对剩余生产任务'],
    'content-plan': ['核对本批内容范围与所选操作', '按所选批次操作继续'],
    'version-scope': ['核对本版已交付和暂缓的内容', '按确认范围核对集成条件'],
    'final-acceptance': ['从正式入口核对整版交付和遗留问题', '核对整体验收证据，不自动发布'],
    'foundation-review': ['核对基础工程回读和验证证据', '基础工程完成后进入阶段 5 需求拓展'],
  };

  /** 等待、已发送和无法确定是否送达有不同恢复入口，不能在状态待查时引导再次提交。 */
  function instruction(button, options) {
    const { busy, complete, sent, blocker, task, after, feedback, waiting } = options;
    const label = button.textContent?.trim();
    const click = '点击「' + label + '」';
    if (disconnected) return '工坊连接已断开。请先恢复连接，再刷新核对提交状态。';
    if (delivery === 'ack-failed') return '请重新打开当前审阅卡，核对是否加载成功。';
    if (delivery === 'delivering' || delivery === 'queuing') return '正在交接审阅结果，请等待回执。';
    if (delivery === 'delivery-unknown') return '点击「查询状态」核对是否送达，先不要重复发送。';
    if (delivery === 'blocked') return '查看阻断原因，处理后点击「重试继续」。';
    if (busy) return complete ? '正在交接审阅结果，请等待回执。' : '正在处理当前操作，请稍候。';
    if (waiting) return waiting;
    if (complete || sent) {
      if (delivery === 'review-ready' || delivery === 'opened') return '下一项已就绪。请到工坊待办打开新审阅。';
      if (delivery === 'completed') return '本轮已完成。返回工坊查看当前进度和剩余待办。';
      if (sent || ['waiting', 'running', 'notified'].includes(delivery)) {
        return feedback ? '等 Codex 调整后，在工坊待办核对修订稿。' : '等待 Codex 处理。出现新待办后再打开审阅。';
      }
      if (button.hidden || button.disabled || !label) return '返回工坊查看本轮结果和剩余待办。';
      return click + '通知 Codex，无需重新审阅。';
    }
    if (blocker) return blocker;
    if (button.hidden || button.disabled || !label) return '查看卡内的待处理项，补齐后再提交。';
    if (feedback) return click + '提交修改意见，本次不确认通过。';
    return task.replace(/[。！]$/u, '') + '，' + click + '。' + (after ? after.replace(/。$/u, '') + '。' : '');
  }

  /** 提示放在现有提交栏，控件、焦点和审批条件完全由卡片自身维护。 */
  function render() {
    if (!current) return;
    const { element, button, options } = current;
    const text = '下一步 · ' + instruction(button, options);
    if (element.textContent !== text) element.textContent = text;
  }

  /** 只用文本展示真实按钮名，动态候选的标题不能被解释为 HTML。 */
  function guide(anchor, button, options) {
    if (!anchor?.before || !button) return;
    if (current?.anchor !== anchor) {
      const element = document.createElement('p');
      element.className = 'workshop-review-guide';
      element.setAttribute('role', 'status');
      element.setAttribute('aria-live', 'polite');
      anchor.before(element);
      current = { anchor, element };
    }
    current.button = button;
    current.options = options;
    render();
  }

  /** 只统计候选版已有的验收结论，浏览标签不会将待人工体验或不适用计入通过。 */
  guide.acceptanceTabs = (snapshot, nav) => {
    const acceptance = snapshot.finalAcceptance;
    const summary = document.getElementById('acceptance-progress');
    nav.classList.toggle('acceptance-tabs', Boolean(acceptance));
    summary.hidden = !acceptance;
    if (!acceptance) return;
    const { checks, candidate } = acceptance;
    const labels = { PASS: '已通过', FAIL: '需修复', PENDING: '待验证',
      HUMAN: snapshot.decision === 'APPROVED' ? '已人工确认' : '待人工体验', NA: '不适用' };
    const progress = [`候选版本 ${candidate}`, `共 ${checks.length} 项`];
    for (const [status, label] of Object.entries(labels)) {
      const count = checks.filter(check => check.status === status).length;
      if (count) progress.push(`${label} ${count}`);
    }
    summary.textContent = progress.join(' · ');
    // 每项详情沿用原审阅项标识，只有标题和结论取自同序验收清单。
    return checks.map(({ label, status }, index) => ({ id: snapshot.items[index].id, label, status: labels[status] }));
  };

  /** 二维图稿和组内交付可能与主项的决定不同，先解释实际禁用原因，再说明整批提交范围。 */
  guide.stage5 = (elements, snapshot, state) => {
    const { busy, sent, feedback, pending, mustSelect, missingChoices, designReview, ready, groupBlocked } = state;
    const [goal, after] = snapshot.graybox?.mode === 'partial'
      ? ['核对局部验证范围和未验证项', '补齐完整玩法后重新送审']
      : snapshot.kind === 'global-art-boards' && snapshot.choiceGroups
      ? ['核对各专项与选中的一套 UI，混搭要求请写入修改意见', '按选中原图另行制作公共 UI 规范']
      : goals[snapshot.kind] ?? ['核对本卡各项材料和结论', '根据本轮决定继续处理'];
    const task = snapshot.decision === 'PENDING' && snapshot.finalAcceptance?.checks.some(check => check.status === 'HUMAN')
      ? '请从正式入口亲自体验所有「待人工体验」项，核对后整卡一次确认' : goal;
    const grouped = Boolean(snapshot.delivery?.peers?.length || snapshot.deliveryResults?.length);
    const jump = missingChoices && document.getElementById('choice-jump');
    const retry = !ready && !designReview && document.getElementById('comparison-retry');
    const blocker = state.warning ? '可继续编辑草稿，请核对工程改动后重新验证。'
      : pending ? '请先在未保存的条目点击「保存」或「取消编辑」。'
      : mustSelect ? '切换到想采用的方案，勾选「选择此项」后再确认。'
      : missingChoices ? jump && !jump.hidden && jump.textContent ? '点击「' + jump.textContent + '」，逐题选择答案。'
        : '请完成卡内尚未选择的必选项，再提交审阅。'
      : !feedback && !ready && snapshot.finalAcceptance ? '暂不能确认。请查看需修复或待验证的项目，填写修改意见退回。'
      : !feedback && !ready ? designReview?.failed.size ? '切回失败页，点击「重新加载图片」或填写修改意见退修。'
        : designReview && !designReview.valid ? '请在修改意见中说明缺失的设计稿，提交退修。'
          : designReview ? elements.imageNext?.hidden ? '等待当前设计稿显示后再核对。'
            : '当前图显示后，点击「查看下一张未读设计稿」或切换标签逐张核对。'
          : retry && !retry.hidden ? '点击「重试读取对照图」，或填写修改意见退修。' : '等待对照图加载完成，再核对差异。'
      : groupBlocked && snapshot.delivery?.peers?.some(peer => peer.choiceGroups) ? '请核对同组灰盒声明和图片，或在对应项填写修改意见。'
      : groupBlocked ? '请展开同组未就绪的图片逐一核对，或在对应项填写修改意见。' : '';
    const complete = snapshot.decision !== 'PENDING';
    const revise = complete ? snapshot.decision === 'REJECTED' || snapshot.feedbackOnly
      || snapshot.deliveryResults?.some(row => row.decision === 'REJECTED') : !grouped && feedback;
    guide(elements.status, elements.approve, { busy, complete, sent, feedback: revise, blocker,
      task: grouped ? '逐项核对下方确认与退修数量' : task, after: grouped ? '各项按各自意见处理' : after });
  };

  /** 同一窗口内只有实际交接回执才能改变发送指引，不把任意工具调用视为已送达。 */
  guide.delivery = status => { delivery = status; render(); };
  /** 断线时禁止提示用户经旧通道重发，恢复后重新展示当前操作。 */
  guide.connection = value => { disconnected = value; render(); };
  window.workshopReviewGuide = guide;
})();
