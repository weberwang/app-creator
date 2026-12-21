/** 当前阶段仍可能显示 current，真实阻断以工作项为准。 */
function workshopItemBlocked(item) {
  return item.state === 'BLOCKED' || item.diagnosticStatus === 'BLOCKED' || Boolean(item.blocking?.length);
}

/** 同一项目可以有多个同时受阻的模块，详情只保留选中工作项。 */
function workshopBlockedItems(snapshot, stageId, modulePath) {
  return (snapshot.workItems || []).filter((item) => item.projectId === snapshot.current?.projectId
    && item.stageId === stageId && (!modulePath || item.path === modulePath) && workshopItemBlocked(item));
}

/** 使用实际阶段、模块和审阅名称生成可按顺序操作的路径，不从错误消息猜测目标。 */
function workshopActionPath(stage, ...steps) {
  const name = [stage?.number && '阶段 ' + stage.number, stage?.label].filter(Boolean).join(' ');
  return ['研发流程', name, ...steps].filter(Boolean).join(' → ');
}

/** 没有卡片可以解除工程阻断时，指向当前工作项并说明恢复步骤。 */
function workshopBlockedPath(stage, item, overview) {
  return workshopActionPath(stage, item.title, overview && '查看详情', item.visualStage,
    '按受阻原因处理', '在原对话继续验证', '刷新工坊');
}

/** 当前页可能是下游模块。从项目进度直达最早失效的阶段或受阻项，点击时再读取正式卡片。 */
function renderWorkshopProgressLinks(container, snapshot, makeElement, selectStage) {
  const items = (snapshot.workItems || []).filter((item) => item.projectId === snapshot.current?.projectId);
  for (const item of items) {
    const stale = item.staleStageIds?.[0];
    const stage = snapshot.stages?.find((row) => row.id === (stale || item.stageId));
    if (!stage || (!stale && !workshopItemBlocked(item))) continue;
    const line = makeElement('li', 'workshop-recheck');
    const title = [stage.label, item.title, !stale && item.visualStage].filter(Boolean).join(' · ');
    const targets = snapshot.reviewEntries.filter((row) => row.stageId === stage.id
      && row.workItemPath === item.path && workshopActionable(row));
    line.append(makeElement('strong', '', title + (stale ? ' · 需重新确认' : ' · 受阻')));
    if (!stale && item.blocking?.length) line.append(makeElement('span', '', item.blocking.join('、')));
    // 不根据报错文本猜卡片。只有已绑定的明确入口或上游阶段的唯一重审项可以直达。
    if (!stale && targets.length) {
      for (const target of targets) {
        const label = targets.length === 1 ? '立即处理' : '立即处理 · ' + target.title;
        line.append(makeWorkshopModuleAction(makeElement, label, '立即处理' + title + '的' + target.title,
          () => selectStage(stage.id, false, target.id, { workItemPath: item.path, reviewId: target.id, entry: true })));
      }
    } else {
      const label = stale ? '前往重新确认' : '查看受阻项';
      line.append(makeWorkshopModuleAction(makeElement, label, label + ' · ' + title,
        () => selectStage(stage.id, false, undefined, { workItemPath: item.path, navigateOnly: !stale, recheckOnly: Boolean(stale) })));
    }
    container.append(line);
    container.hidden = false;
  }
}

/** 阶段标题与详情使用相同的项目和模块范围，避免把其他工作项的阻断显示在当前卡片。 */
function renderWorkshopHeading(elements, snapshot, stage, modulePath, labels) {
  const current = snapshot.current;
  const module = stage.id === 'scene-production';
  const items = (snapshot.workItems || []).filter((item) => item.stageId === stage.id
    && item.projectId === current?.projectId && (!module || item.path === modulePath));
  const blocked = workshopBlockedItems(snapshot, stage.id, modulePath);
  elements.previewTitle.textContent = stage.label;
  elements.stageState.textContent = (blocked.length && stage.status !== 'stale' && labels.blocked)
    || (stage.status === 'current' && current?.stateLabel) || labels[stage.status] || stage.statusLabel || '';
  elements.stageState.hidden = !elements.stageState.textContent;
  const engineering = ['foundation-engineering', 'cross-module-integration', 'global-integration-validation'].includes(stage.id);
  elements.stageSummary.textContent = engineering && !blocked.length ? items.map(({ title, stateLabel }) =>
    [title, stateLabel].filter(Boolean).join(' · ')).filter(Boolean).join('\n') : '';
  elements.stageSummary.hidden = !elements.stageSummary.textContent;
}

/** 待处理清单仅展示本轮可操作的审阅。辅助工具、历史和未送审的记录不参与下一项定位。 */
function workshopActionable(row) {
  if (!row?.id || !row.title || row.current === false || ['RESET', 'SUPERSEDED', 'NOT_REQUIRED'].includes(row.status)
    || ['game_balance', 'local-reference'].includes(row.kind)) return false;
  if (row.recheck) return Boolean(row.recheck.key && !row.recheck.upstreamStageId && !row.recheck.upstreamReviewId);
  return isCurrentWorkshopReview(row) && workshopReviewState(row) === 'PENDING' && row.openable === true;
}

/** 只有已明确指向同一工作项的前置审阅才可直接打开。跨阶段先读取目标详情。 */
function renderWorkshopProgress({ container, snapshot, stage, modulePath, records, reviews, notice, makeElement,
  selectStage, openReview, history, upstream }) {
  const blocked = workshopBlockedItems(snapshot, stage.id, modulePath);
  const rechecks = records.filter((row) => row.recheck && row.current !== false
    && !['RESET', 'SUPERSEDED', 'NOT_REQUIRED'].includes(row.status));
  const ready = reviews.filter(workshopActionable);
  const actions = [...rechecks.filter(workshopActionable), ...ready];
  const issues = blocked.length || rechecks.length || notice || upstream || ['blocked', 'stale'].includes(stage.status);
  if (!issues && ready.length < 2) return;
  const list = makeElement('div', 'workshop-progress-actions');
  const buttons = new Map();

  /** 以记录对象去重，同一前置审阅被多项依赖时只提供一个执行入口。 */
  function addAction(row) {
    if (buttons.has(row)) return;
    const line = makeElement('div', 'workshop-recheck');
    const owner = snapshot.workItems?.find((item) => item.path === row.workItemPath);
    const title = [owner?.title, row.visualStage, row.title, row.batchId].filter(Boolean).join(' · ');
    line.append(makeElement('strong', '', title + (row.recheck ? ' · 需重新确认' : ' · 待审阅')));
    if (row.recheck) line.append(makeElement('span', '', row.recheck.message));
    buttons.set(row, renderWorkshopReviewAction(line, row, makeElement, openReview, undefined, true));
    if (row.recheck && history && row.historyId) line.append(makeWorkshopModuleAction(makeElement, '回看记录',
      '回看' + row.title + '的审阅记录', (button) => history.open(row.historyId, row.workItemPath, { button, label: '返回阶段详情' })));
    list.append(line);
  }

  /** 只展示服务端给出的依赖，不拿同名卡片或下一条可用记录替代缺失目标。 */
  function addNotice(problem, row) {
    const destination = snapshot.stages.find((item) => item.id === (problem.upstreamStageId || stage.id));
    const same = destination?.id === stage.id;
    const prior = same && problem.upstreamReviewId && [...records, ...reviews].find((item) =>
      item.id === problem.upstreamReviewId && (!row || item.workItemPath === row.workItemPath));
    const line = makeElement('div', 'workshop-recheck');
    if (row) line.append(makeElement('strong', '', row.title + ' · 需重新确认'));
    line.append(makeElement('span', '', problem.message));
    const linked = destination && (problem.upstreamStageId || problem.upstreamReviewId);
    if (linked) {
      const target = prior && actions.find((item) => item.id === prior.id && item.workItemPath === prior.workItemPath);
      line.append(makeElement('span', 'workshop-action-path', workshopActionPath(destination,
        prior?.title || '查看待处理项', target && (target.recheck?.returnRequired ? '重新审阅' : '立即处理'))));
      if (!target) {
        const label = same ? '查看前置审阅' : '前往上游阶段';
        line.append(makeWorkshopModuleAction(makeElement, label, label, () => selectStage(destination.id, false,
          problem.upstreamReviewId, { workItemPath: row?.workItemPath, reviewId: problem.upstreamReviewId })));
      }
    } else {
      line.append(makeElement('span', 'workshop-action-path', workshopActionPath(stage, row?.title,
        '补齐或修复审阅材料后刷新工坊', '必要时重新送审')));
    }
    if (row?.historyId && history) line.append(makeWorkshopModuleAction(makeElement, '回看记录',
      '回看' + row.title + '的审阅记录', (button) => history.open(row.historyId, row.workItemPath, { button, label: '返回阶段详情' })));
    list.append(line);
  }

  for (const item of blocked) {
    const reason = item.blocking?.join('、') || '工作项受阻，请核对当前依赖。';
    list.append(makeElement('strong', '', [item.title, reason].filter(Boolean).join(' · ')));
    if (!actions.some((row) => row.workItemPath === item.path) && !notice && !rechecks.some((row) => row.workItemPath === item.path)) {
      list.append(makeElement('span', 'workshop-action-path', workshopBlockedPath(stage, item, false)));
    }
  }
  if (notice) addNotice(notice);
  for (const row of rechecks) {
    if (workshopActionable(row)) addAction(row);
    else addNotice(row.recheck, row);
  }
  for (const row of ready) addAction(row);
  if (!list.childElementCount && ['blocked', 'stale'].includes(stage.status)) {
    list.append(makeElement('span', 'workshop-action-path', workshopActionPath(stage,
      '核对审阅依据和前置任务', '补齐材料并重新送审', '刷新工坊')));
  }
  if (list.childElementCount) {
    container.append(list);
    container.hidden = false;
  }
  // 上游只有阶段标识时，必须只有一个可处理项且无需回退。普通刷新从不进入此分支。
  if (!upstream || upstream.navigateOnly || notice) return;
  const matches = actions.filter((row) => (!upstream.reviewId || (upstream.entry ? row.entryId : row.id) === upstream.reviewId)
    && (!upstream.workItemPath || row.workItemPath === upstream.workItemPath) && (!upstream.recheckOnly || row.recheck));
  // 失效的会话只可重新选择。阶段详情已换成新代次时，即使原槽相同也不代开新稿。
  if (upstream.reviewId && !matches.length) {
    container.append(makeElement('span', 'workshop-action-path', '原审阅已变化，请刷新工坊并重新选择当前待办。'));
    container.hidden = false;
    return;
  }
  if (!upstream.reviewId && rechecks.length && !matches[0]?.recheck) return;
  if (matches.length === 1 && buttons.get(matches[0])) return { row: matches[0], button: buttons.get(matches[0]) };
}

/** 提交后只定位下一项，不把选中状态当作用户点击或新送审指令。 */
function workshopNextReview(snapshot, stageId, reviewed, followStage) {
  const eligible = snapshot.reviewEntries.filter((row) => row.id !== reviewed && workshopActionable(row)
    && snapshot.stages.some((stage) => stage.id === row.stageId));
  const local = eligible.find((row) => row.stageId === stageId);
  if (local) return local;
  const stale = snapshot.stages.find((stage) => stage.status === 'stale');
  if (stale) return { stageId: stale.id };
  if (eligible.length) return eligible[0];
  // 未打开过的模块可能只有概览登记的待审项，回到概览后由最新工作项排序定位。
  if (followStage && (followStage !== stageId || stageId === 'scene-production')) return { stageId: followStage };
}
