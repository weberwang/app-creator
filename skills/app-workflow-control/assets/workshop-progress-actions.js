/** 概览和详情共用阶段顺序。轻量模块只展示 V0，不虚构后续阶段。 */
function workshopModuleStages(item, stages = []) {
  if (!item || (item.stageId && item.stageId !== 'scene-production')) return [];
  if (!item.visualStage && !item.productionAnalysis && item.type !== 'MODULE') return [];
  // 进度可以先于阶段说明到达。只允许访问模块的五个固定视图，名称由工坊提供。
  const ids = item.visualStage ? ['V0', 'V1', 'V2', 'V3', 'V4'] : ['V0'];
  return ids.map(id => stages.find(step => step.id === id) ?? { id });
}

/** 无视觉阶段的模块仍有独立的工程详情，空标识沿用不传 visualStage 的读取方式。 */
function workshopModuleTabs(item, stages) {
  const steps = workshopModuleStages(item, stages);
  if (!steps.length) return steps;
  if (!item.visualStage) return [...steps, { id: '', label: '模块详情' }];
  return steps.slice(0, steps.findIndex(step => step.id === item.visualStage) + 1);
}

/** 返修时可以重开需求讨论，不把已进入 V2 至 V4 的模块标成尚未开始。 */
function workshopAnalysisPending(item) {
  return item.state !== 'COMPLETE'
    && item.reviews?.some(row => row.visualStage === 'V0' && workshopReviewState(row) === 'PENDING');
}

/** 需求与生产分析分别核对，一方就绪不能代替另一方。 */
function workshopAnalysisRequired(item) {
  const analysis = item.productionAnalysis;
  return item.state !== 'COMPLETE' && analysis && (analysis.requirementsPending || analysis.status !== 'ready');
}

/** 只改变详情的初始落点，不改动工作项真实的工程阶段。 */
function workshopModuleFocus(item) {
  if (workshopAnalysisPending(item) || workshopAnalysisRequired(item)) return 'V0';
  return item.visualStage;
}

/** 概览只指示进度，统一从“查看详情”进入对应模块的同级标签。 */
function renderWorkshopModuleProgress(card, item, stages, currentStage, makeElement) {
  const steps = workshopModuleStages(item, stages);
  const current = currentStage ? steps.findIndex(row => row.id === currentStage) : steps.length;
  if (!steps.length || current < 0) return;
  const progress = makeElement('ol', 'workshop-module-progress');
  progress.setAttribute('aria-label', item.title + '的模块进度');
  for (const [index, step] of steps.entries()) {
    const info = step.id === 'V0' && item.productionAnalysis;
    const pending = step.id === 'V0' && workshopAnalysisPending(item);
    const needsAnalysis = pending || (step.id === 'V0' && workshopAnalysisRequired(item));
    const done = item.state === 'COMPLETE' || (index < current && !needsAnalysis);
    const active = !done && index === current;
    const node = makeElement('li', done ? 'is-done' : needsAnalysis && !active ? 'is-incomplete' : '', step.id);
    if (active) node.setAttribute('aria-current', 'step');
    // 将原概览的评分和变化数量放在进度说明中，避免旧评分误导返修判断。
    const score = info && (info.partial ? '请在 V0 详情核对跨模块变更与评分'
      : info.delta?.qualityStale ? '需重新评分' : globalThis.WorkshopQuality?.compact(info.quality) || '未评分');
    const state = pending ? '待确认' : active ? '当前' : done ? '已完成' : needsAnalysis ? '待补齐' : '待进行';
    node.title = [step.id, step.label, state, info && workshopAnalysisSummary(info), score && '专项评分 ' + score].filter(Boolean).join(' · ');
    node.setAttribute('aria-label', node.title);
    progress.append(node);
  }
  card.append(progress);
}

/** 翻页只提交新偏移量，保留阶段视图对请求代次和滚动位置的管理。 */
function renderWorkshopModulePager(container, makeElement, page, count, onPage) {
  if (!page || !onPage || (!page.offset && page.total <= count)) return;
  const { offset, limit, total } = page;
  // 短页按真实返回条数前进，末页后退仍按设定页长定位。
  const end = offset + count;
  const nav = makeElement('nav', 'workshop-history-nav');
  nav.setAttribute('aria-label', '模块分页');
  const previous = makeWorkshopModuleAction(makeElement, '上一页', '上一页模块', () => onPage(Math.max(0, offset - limit)));
  const next = makeWorkshopModuleAction(makeElement, '下一页', '下一页模块', () => onPage(end));
  previous.disabled = !offset;
  next.disabled = !count || end >= total;
  const range = count ? '第 ' + (offset + 1) + (count > 1 ? '–' + end : '') + ' 项，共 ' + total + ' 项' : '本页暂无模块';
  nav.append(previous, makeElement('span', 'workshop-muted', range), next);
  container.append(nav);
}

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
  container.replaceChildren();
  for (const value of Array.isArray(snapshot.warnings) ? snapshot.warnings : []) {
    const text = typeof value === 'string' ? value : value?.message || value?.reason || value?.description;
    if (text) container.append(makeElement('li', '', text));
  }
  container.hidden = container.childElementCount === 0;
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
  if (module && modulePath) window.workshopReviewVisual?.moduleId?.(elements.previewTitle, items[0]?.id);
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

/** 仅当前轮次中需重新核对的记录可以阻断下一步。 */
function workshopRequiresRecheck(row) {
  return row.recheck && row.current !== false && !['RESET', 'SUPERSEDED', 'NOT_REQUIRED'].includes(row.status);
}

/** 只有已明确指向同一工作项的前置审阅才可直接打开。跨阶段先读取目标详情。 */
function renderWorkshopProgress({ container, snapshot, stage, modulePath, records, reviews, notice, makeElement,
  selectStage, openReview, history, upstream }) {
  const blocked = workshopBlockedItems(snapshot, stage.id, modulePath);
  const rechecks = records.filter(workshopRequiresRecheck);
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
    const owner = snapshot.workItems?.find((item) => item.path === row.workItemPath && item.projectId === snapshot.current?.projectId);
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

/** 只用详情回读后仍然存在的入口提示操作，提交成功本身不代表阶段完成或新稿已就绪。 */
function workshopReviewHint(snapshot, stage, reviewed, reviews, { records = [], notice, items, modulePath, selectedReviewId }) {
  const modules = items?.filter((item) => item.state !== 'COMPLETE' && !item.unavailable) || [];
  const rows = [...reviews, ...modules.flatMap((item) => item.reviews)];
  const ready = rows.filter((row) => row.id !== reviewed.id && row.entryId !== reviewed.id && workshopActionable(row));
  const recheck = records.find(workshopRequiresRecheck);
  const problem = notice || recheck?.recheck;
  if (problem?.upstreamStageId || problem?.upstreamReviewId) {
    const prior = snapshot.stages.find((row) => row.id === problem.upstreamStageId);
    return prior && prior.id !== stage.id ? '下一步请前往「' + prior.label + '」，先核对前置审阅。'
      : '下一步请按下方提示先核对前置审阅。';
  }
  if (recheck && !notice && workshopActionable(recheck)) {
    const action = recheck.recheck.returnRequired ? '重新审阅' : '立即处理';
    return '下一步请重新核对「' + recheck.title + '」，点击「' + action + '」。';
  }
  if (problem || stage.status === 'stale') return '下一步请按下方提示核对材料，重新确认失效的审阅。';

  // 模块概览的回读晚于工坊快照，已完成的模块和未能读取的材料都不能当作新待办。
  const blocked = items ? modules.find((item) => item.blockedReason || item.state === 'BLOCKED')
    : workshopBlockedItems(snapshot, stage.id, modulePath)[0];
  if (blocked || (!modulePath && stage.status === 'blocked')) {
    const name = blocked?.title || stage.label;
    const action = blocked && ready.find((row) => row.workItemPath === (blocked.workItemPath || blocked.path));
    if (action) return '「' + name + '」受阻。请先在「' + action.title + '」旁点击「立即处理」。';
    return '下一步请先处理「' + name + '」的阻断，按下方提示核对原因并恢复验证。';
  }
  const target = ready.find((row) => row.id === selectedReviewId) || ready.find((row) => row.workItemPath === reviewed.workItemPath) || ready[0];
  if (target) {
    const module = modules.find((item) => item.workItemPath === target.workItemPath);
    const owner = module || snapshot.workItems?.find((item) => item.path === target.workItemPath && item.projectId === snapshot.current?.projectId);
    const name = [owner?.title, target.visualStage || owner?.visualStage, target.title, target.batchId].filter(Boolean).join(' · ');
    const multiple = module ? module.reviews.filter((row) => workshopReviewState(row) === 'PENDING').length > 1
      : !items && reviews.filter(workshopActionable).length > 1;
    return '下一步请审阅「' + name + '」，点击「' + (multiple ? '立即处理' : '打开审阅卡') + '」。';
  }
  if (items?.some((item) => item.unavailable)) return '部分工作项暂时无法读取，请刷新工坊核对待办。';
  const pending = rows.find((row) => workshopReviewState(row) === 'PENDING' && !['game_balance', 'local-reference'].includes(row.kind));
  if (pending) return pending.id === reviewed.id || pending.entryId === reviewed.id
    ? '本次审阅仍显示待审，请刷新工坊核对结果，无需重复提交。'
    : '「' + pending.title + '」尚未送审，请回到原对话等待 Codex 补齐材料并送审。';
  if (rows.some((row) => workshopReviewState(row) === 'ROUTES_SELECTED')) return '已选择路线，请等待 Codex 同步相关章节，再刷新工坊。';
  if (rows.some((row) => workshopReviewState(row) === 'REJECTED')) return '请等待 Codex 按修改意见调整并重新送审，可在原对话查看进度。';
  // 其他阶段有待办时提供明确去向，不在后台预取或打开它的详情。
  const upcoming = snapshot.stages.find(item => item.id !== stage.id
    && snapshot.reviewEntries?.some(row => row.stageId === item.id && workshopActionable(row)));
  if (upcoming) return '下一步请点击「' + upcoming.label + '」查看待审项。';
  return '当前阶段暂无待审项。请回到原 Codex 对话查看进度，有新送审时刷新工坊。';
}
