/** 主项和同批附项各自展示目标与实测结果。路径、命令只作为纯文本放在折叠区，避免混入审阅说明和自动图解。 */
window.renderDeliverySummary = function renderDeliverySummary(root, panel, make) {
  const data = panel.items[0].deliverySummary;
  root.replaceChildren();
  root.hidden = !data;
  if (!data) return;
  root.append(make('h3', '', '交付目标'), make('p', '', data.objective));
  if (data.entry) root.append(make('p', '', '体验入口 · ' + data.entry));
  root.append(make('h3', '', '验证结果'));
  for (const issue of data.issues) root.append(make('p', 'error', issue));
  if (data.results.length) {
    const list = make('ul');
    for (const result of data.results) list.append(make('li', '', result));
    root.append(list);
  }
  if (panel.decision === 'PENDING') {
    root.append(make('p', '', data.pending.length ? '待核验 · ' + data.pending.join('、') : '待人工审阅 · 确认本轮结果或填写修改意见'));
  }
  const details = make('details', 'delivery-details');
  details.append(make('summary', '', '查看文件、验证命令与证据'), make('div', 'description', data.details.join('\n')));
  root.append(details);
};

/** 集中审阅以已展示的待审成员为准，不把计划中的其他批次自动列入决定。 */
window.validStage5Delivery = function validStage5Delivery({ delivery, stage, kind, mode }, choices) {
  const { batchId, peers, batchIds, levelIds, representativeLevels } = delivery;
  /** 分组内所有成员使用同一标记类型，缺少标识时不允许静默显示成关卡。 */
  function validContent(item) {
    if (delivery.contentIds === undefined) return item.contentIds === undefined;
    return Array.isArray(item.contentIds) && item.contentIds.length > 0
      && item.contentIds.every(id => typeof id === 'string' && id.trim());
  }
  return mode === 'all' && Array.isArray(batchIds) && batchIds.includes(batchId)
    && validContent(delivery)
    && Array.isArray(levelIds) && Array.isArray(representativeLevels) && Array.isArray(peers)
    && new Set(peers.map(peer => peer?.key)).size === peers.length
    && new Set([batchId, ...peers.map(peer => peer?.batchId)]).size === peers.length + 1
    && peers.every(peer => typeof peer?.key === 'string' && peer.key && batchIds.includes(peer.batchId)
      && validContent(peer) && peer.mode === 'all' && peer.stage === stage && peer.kind === kind && peer.decision === 'PENDING'
      && ((peer.choiceGroups === undefined && peer.choiceAnswers === undefined && peer.graybox === undefined)
        || choices?.valid({ ...peer, delivery }))
      && (!peer.comparison || Array.isArray(peer.comparison.views))
      && Array.isArray(peer.levelIds) && Array.isArray(peer.items) && peer.items.length
      && peer.items.every(item => typeof item?.id === 'string' && typeof item.title === 'string'));
};

/** 主项沿用原有标签、附件和草稿，附项各自持有反馈和图片状态。 */
window.createStage5Delivery = function createStage5Delivery(panel, {
  make, elements, appendReviewMark, renderStatus, images, validDesign,
}) {
  const { delivery } = panel;
  const scope = document.getElementById('delivery-scope');
  const marks = document.getElementById('delivery-marks');
  const list = document.getElementById('delivery-peers');
  const controls = [];
  let disposed = false, current;

  /** 普通批次用内容或对象标识，避免将应用页面等误标为关卡。 */
  function heading({ batchId, levelIds, contentIds }) {
    if (contentIds) return '批次 ' + batchId + ' · 内容 ' + contentIds.join('、');
    return '批次 ' + batchId + (levelIds.length ? ' · 关卡 ' + levelIds.join('、') : '');
  }

  /** 标记只写入所属工作项，标识来自这次审阅的原始范围。 */
  function addMarks(root, item, field) {
    const ids = item.contentIds ?? item.levelIds;
    const type = item.contentIds ? '内容' : '关卡';
    root.hidden = !ids.length;
    if (root.hidden) return;
    root.className = 'actions delivery-marks';
    root.append(make('span', 'meta', '标记' + type));
    for (const id of ids) {
      const button = make('button', '', id);
      button.type = 'button';
      button.addEventListener('click', () => appendReviewMark(type + ' ' + id, field));
      root.append(button);
      controls.push(button);
    }
  }

  /** 同时只展开一处附项预览。三图对照作为整体开合，收起即释放图片节点上的大图。 */
  function preview(root, label) {
    const button = make('button', '', label);
    button.type = 'button';
    root.append(button);
    const entries = [];

    /** 之前已成功显示的图片收起后仍算已读，未显示的图片保留待核对状态。 */
    function close() {
      current = undefined;
      for (const entry of entries) entry.close();
      button.setAttribute('aria-expanded', 'false');
      button.textContent = label;
    }
    /** 主动展开才读取，连续点击当前项只切换显示，不重复派发。 */
    function open() {
      if (disposed || current === group) return;
      current?.close();
      current = group;
      button.setAttribute('aria-expanded', 'true');
      button.textContent = '收起预览';
      for (const entry of entries) void entry.load();
      renderStatus();
    }
    const group = { button, entries, open, close };
    button.setAttribute('aria-expanded', 'false');
    button.addEventListener('click', () => {
      if (current === group) { close(); renderStatus(); }
      else open();
    });
    return group;
  }

  /** 同名图由成员键、原始图源和条目标识共同定位，只有成功解码才解除该项限制。 */
  function addImage(root, row, item, comparison) {
    const group = comparison || preview(root, '查看图片');
    const source = comparison && 'comparison';
    let version = 0;
    const frame = make('div', 'image-frame');
    const image = make('img');
    image.alt = item.label || item.title;
    frame.append(image);
    const status = make('p', 'meta');
    const retry = make('button', '', '重试读取图片');
    const zoom = make('button', '', '查看原始尺寸');
    zoom.type = retry.type = 'button';
    zoom.addEventListener('click', () => {
      const original = !frame.classList.contains('original');
      frame.classList.toggle('original', original);
      zoom.textContent = original ? '适应卡片' : '查看原始尺寸';
    });
    // 同批附项有独立的主稿尺寸，不能沿用第一项的视口或预览选择。
    const mapping = source === 'comparison' && item.id === 'master' ? row.peer.comparison.designMapping : item.designMapping;
    const design = mapping && make('div');
    if (design) {
      root.append(design);
      window.stage5DesignImage(design, mapping, make, frame, zoom);
    }
    root.append(frame, status, retry, zoom);

    /** 移除原图时同时撤销在途解码，防止切换后把未展示的内容计入审批。 */
    function close() {
      version++;
      retry.hidden = frame.hidden = zoom.hidden = true;
      if (design) design.hidden = true;
      image.removeAttribute('src');
      status.textContent = row.pending.has(image) ? '待核对' : '已显示';
    }

    /** 读取失败只影响该成员，可重试或单独写意见退修。 */
    function fail() {
      if (disposed || current !== group) return;
      version++;
      images.discard(item, row.peer.key, source);
      row.pending.set(image, group);
      frame.hidden = zoom.hidden = true;
      if (design) design.hidden = true;
      status.textContent = '图片无法显示，请重试或填写该项修改意见。';
      retry.hidden = false;
      renderStatus();
    }

    /** 不把已收起的图片标为就绪，也不因重试影响同组其他对照图。 */
    async function load() {
      const request = ++version;
      row.pending.set(image, group);
      retry.hidden = true;
      status.textContent = '正在读取图片…';
      try {
        const data = await images.read(item, row.peer.key, source, () => current === group && !disposed);
        if (disposed || request !== version) return;
        image.src = data;
        frame.hidden = false;
        await image.decode();
        if (disposed || request !== version) return;
        row.pending.delete(image);
        status.textContent = '';
        if (design) design.hidden = false;
        zoom.hidden = frame.classList.contains('design-viewport');
        renderStatus();
      } catch { if (request === version) fail(); }
    }
    image.addEventListener('error', () => { if (!frame.hidden) fail(); });
    retry.addEventListener('click', () => { if (!retry.hidden && current === group) void load(); });
    row.pending.set(image, group);
    group.entries.push({ close, load });
    close();
  }

  /** 呈现与主项相同的说明、实体子项、试玩反馈和可读附件，路径不用于显示或取图。 */
  function addItem(root, row, item) {
    root.append(make('h3', '', item.title));
    if (item.hasImage) addImage(root, row, item);
    if (item.description || item.descriptionHtml) {
      const text = make('div', 'description');
      renderWorkshopReviewMarkdown(text, item.descriptionHtml, item.description || '');
      if (row.peer.moduleChangeSummary && row.peer.kind === 'module-plan' && item === row.peer.items[0]) {
        window.workshopReviewVisual?.compact(text, '展开完整方案说明', { force: true });
      }
      root.append(text);
    }
    if (item.feedbackPlan) {
      const plan = make('div');
      window.workshopReviewVisual?.feedback?.(plan, item.feedbackPlan, panel.stage !== 'V4');
      root.append(plan);
    }
    renderWorkshopReviewAttachments(root, item.artifacts);
    for (const child of item.children ?? []) addItem(root, row, child);
  }

  /** 逐项创建输入框，状态刷新不重建节点，避免切页或图片返回时丢失输入。 */
  function addPeer(peer, index) {
    const root = make('section', 'item');
    const field = make('textarea');
    field.maxLength = 4000;
    field.id = 'delivery-feedback-' + index;
    field.placeholder = peer.contentIds ? '如需退修，请注明内容编号、问题和期望调整' : '如需退修，请注明关卡 ID、问题和期望调整';
    field.addEventListener('input', renderStatus);
    const label = make('label', '', peer.batchId + ' 修改意见');
    label.htmlFor = field.id;
    const status = make('p', 'meta');
    const row = { peer, field, status, pending: new Map(), jump: make('button', '', '查看下一处未读图片'),
      valid: (panel.stage !== 'V2' || validDesign(peer)) && (!peer.comparison || peer.comparison.views.length === 3) };
    const title = make('h2', '', peer.title);
    window.workshopReviewVisual?.moduleId?.(title, peer.workItemId);
    root.append(title, make('p', 'meta', heading(peer)));
    if (peer.items[0].deliverySummary) {
      row.deliverySummary = make('section', 'workshop-module-changes');
      window.renderDeliverySummary(row.deliverySummary, peer, make);
      root.append(row.deliverySummary);
    }
    // 同批成员拥有各自的意见和变更范围，不能把附项的差异并入主项。
    if (peer.moduleChangeSummary && window.workshopReviewVisual?.moduleChanges) {
      row.summary = make('section', 'workshop-module-changes');
      window.workshopReviewVisual.moduleChanges(row.summary, peer);
      root.append(row.summary);
    }
    if (peer.comparison) {
      root.append(make('h3', '', '画面对照 · ' + peer.comparison.stateId));
      const group = preview(root, '查看三图对照');
      for (const view of peer.comparison.views) {
        root.append(make('p', 'meta', view.label));
        addImage(root, row, view, group);
      }
    }
    for (const item of peer.items) addItem(root, row, item);
    if (peer.graybox) {
      row.graybox = make('section');
      window.renderStage5Graybox(row.graybox, peer, field, make);
      root.append(row.graybox);
    }
    if (peer.choiceGroups) {
      // 各批可以复用同一题号，控件和意见必须绑定到自己的成员。
      const container = make('div');
      row.choices = window.createProjectReviewChoices(renderStatus, { stage5: true, container, feedback: field });
      root.append(container);
    }
    const buttons = make('div');
    addMarks(buttons, peer, field);
    row.jump.type = 'button';
    row.jump.addEventListener('click', () => {
      const next = Array.from(row.pending.values()).find(group => group !== current);
      next?.open();
      next?.button.scrollIntoView?.({ block: 'nearest' });
    });
    root.append(row.jump, label, buttons, field, status);
    controls.push(field);
    list.append(root);
    return row;
  }

  scope.hidden = false;
  scope.append(make('p', '', '交付组 ' + delivery.deliveryId + ' · ' + heading(delivery)));
  if (delivery.representativeLevels.length) scope.append(make('p', 'meta', '代表关 ' + delivery.representativeLevels.join('、')));
  addMarks(marks, delivery, elements.feedback);
  const rows = delivery.peers.map(addPeer);
  list.hidden = !rows.length;
  const hasGraybox = panel.choiceGroups || rows.some(row => row.choices);
  if (rows.length) scope.append(make('p', 'meta', '本次只提交下方展示的 ' + (rows.length + 1)
    + ' 项。各项分别填写意见，有意见的退修，'
    + (hasGraybox ? '含灰盒声明的批次须逐项勾选才能确认。' : '留空的确认。') + '附件和标签修改只属于第一项。'));
  const partial = panel.graybox?.mode === 'partial' || rows.some(row => row.peer.graybox?.mode === 'partial');
  if (rows.length && partial) scope.append(make('p', 'meta', '局部验证批次只记录本次范围，仍须补齐完整玩法后重新送审。'));

  /** 退修只放宽对应成员的材料要求，其他批次仍须分别看图和确认灰盒。 */
  function blocked() {
    return rows.some(row => !row.field.value.trim() && (!row.valid || row.pending.size
      || row.choices?.answers().some(({ optionIds }) => !optionIds.length)));
  }

  return {
    blocked,
    /** 换版后释放上一轮的预览，已发出的读取结果也不能影响新卡。 */
    clear() {
      disposed = true;
      current?.close();
      for (const node of [scope, marks, list]) { node.replaceChildren(); node.hidden = true; }
    },
    /** 单项继续使用普通提交，集中提交时明确传入每一项决定。 */
    submission() {
      if (!rows.length) return {};
      return { deliveryDecisions: rows.map(({ peer, field, choices }) => {
        const feedback = field.value.trim();
        if (feedback) return { key: peer.key, decision: 'REJECTED', feedback };
        return { key: peer.key, decision: 'APPROVED', ...(choices && { choiceAnswers: choices.answers() }) };
      }) };
    },
    /** 回执顺序可以变化，成员、批次、决定和具体意见必须和本轮输入完全一致。 */
    matches(next, choices) {
      const results = next.deliveryResults ?? [];
      return Array.isArray(results) && results.length === rows.length && rows.every(({ peer, choices: review }, index) => {
        const result = results.find(item => item?.key === peer.key);
        const choice = choices[index];
        return result?.batchId === peer.batchId && result.decision === choice.decision
          && (result.feedback ?? '') === (choice.feedback ?? '') && Boolean(result.decisionRef?.path)
          // 附项没有新状态时不能沿用待审快照作为最终结论。
          && Boolean(result.graybox) === Boolean(peer.graybox)
          // 附项回执只带答案，须用本批原题核对，不能借用主项或相邻批次的勾选。
          && (review ? review.matches(peer, { ...peer, ...result }, choice.choiceAnswers) : result.choiceAnswers === undefined);
      });
    },
    /** 没有宿主续作消息时也逐批说明结果，避免把主项的确认当成整组通过。 */
    handoff(snapshot) {
      if (!rows.length) return;
      const results = [{ ...snapshot, batchId: delivery.batchId }, ...snapshot.deliveryResults];
      return results.map(item => item.batchId + (item.decision === 'REJECTED' ? ' 需修改，' + item.feedback
        : item.graybox?.mode === 'partial' ? ' 仅确认局部验证，须补齐完整玩法再送审' : ' 已确认')).join('\n')
        + (partial ? '\n请处理退修意见，补齐局部验证批次的完整玩法并重新送审。' : results.some(item => item.decision === 'REJECTED')
          ? '\n请仅调整退修项，核对相关影响后重新送审。' : '\n请继续处理各项已确认的内容。');
    },
    /** 主项仍由原有校验控制，附项只追加限制和本次操作涉及的数量。 */
    render(snapshot, busy, needsRevision) {
      const complete = snapshot.decision !== 'PENDING';
      for (const control of controls) control.disabled = busy || complete;
      if (!rows.length) return;
      elements.feedbackLabel.textContent = delivery.batchId + ' · ' + elements.feedbackLabel.textContent;
      let rejected = Number(complete ? snapshot.decision === 'REJECTED' : needsRevision);
      for (const row of rows) {
        if (row.summary) row.summary.hidden = complete;
        row.jump.hidden = !Array.from(row.pending.values()).some(group => group !== current);
        row.jump.disabled = busy;
        if (complete && !row.saved) {
          row.saved = { ...row.peer, ...snapshot.deliveryResults.find(item => item.key === row.peer.key) };
          row.field.value = row.saved.feedback ?? '';
          if (row.deliverySummary) window.renderDeliverySummary(row.deliverySummary, row.saved, make);
          if (row.graybox) window.renderStage5Graybox(row.graybox, row.saved, row.field, make);
        }
        const revise = Boolean(row.field.value.trim());
        const missing = row.choices?.sync(row.saved ?? row.peer, busy || complete, revise);
        if (revise) rejected++;
        const local = row.peer.graybox?.mode === 'partial';
        row.status.textContent = complete ? (revise ? '已退修' : local ? '仅确认局部验证' : '已确认') : revise ? '将退修此项'
          : missing ? '请勾选本批灰盒声明或填写修改意见。'
          : !row.valid ? '材料不完整，请填写修改意见。' : row.pending.size ? '还有 ' + row.pending.size + ' 张图片待核对。'
          : local ? '将仅授权此项局部验证' : '将确认此项';
      }
      if (busy) return;
      const total = rows.length + 1;
      const summary = '确认 ' + (total - rejected) + ' 项，退修 ' + rejected + ' 项' + (partial ? '。局部验证不代表完整玩法通过。' : '');
      if (complete) elements.status.textContent = '已提交，' + summary;
      else {
        elements.approve.disabled ||= blocked();
        elements.approve.textContent = '一次提交 ' + total + ' 项';
        if (blocked()) elements.status.textContent = hasGraybox ? '请核对同组未完成项，或填写对应修改意见。'
          : '同组材料未就绪，请核对图片或填写对应修改意见。';
        else if (!elements.approve.disabled) elements.status.textContent = summary;
      }
    },
  };
};
