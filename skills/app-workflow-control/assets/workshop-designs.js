/** 新设计独立于当前阶段的审阅与续作，不把未提交的内容写进工坊快照。 */
(() => {
  'use strict';

  // 同一个工坊根节点在刷新和切换工作项时复用，切换项目则解除旧输入框和附件的引用。
  const panels = new WeakMap();
  const destinations = { now: '现在制作', after: '指定模块完成后', next: '下个版本', design: '只出设计方案',
    backlog: '存入想法库', discarded: '放弃' };
  const states = { ...destinations, draft: '草稿', review: '待选择', started: '已交接', backlog: '想法库', discarded: '已放弃' };
  const routes = { 'new-module': '新增模块', extend: '扩展已有模块', visual: '视觉调整', content: '内容调整', global: '全局调整' };

  /** 标题、分析和交接内容均可能包含用户原文，只写入文本节点。 */
  function node(tag, text = '', className = '') {
    const result = document.createElement(tag);
    result.textContent = text;
    result.className = className;
    return result;
  }

  /** 所有按钮只操作设计面板，不触发外层表单。 */
  function button(title, action, primary = false) {
    const control = node('button', title, primary ? 'design-primary' : '');
    control.type = 'button';
    control.addEventListener('click', action);
    return control;
  }

  /** 用可见的字段名标记标题与描述。 */
  function label(title, control) {
    const wrapper = node('label', title);
    wrapper.append(control);
    return wrapper;
  }

  /** 去向与等待模块均须明确选择，避免默认指定生产动作。 */
  function select(title, entries) {
    const control = node('select');
    control.setAttribute('aria-label', title);
    for (const [value, text] of [['', title], ...entries]) {
      const option = node('option', text);
      option.value = value;
      control.append(option);
    }
    return control;
  }

  /** 展示分析的流程顺序、路由依据和各项影响，过期结论也可回看。 */
  function impact(area, assessment) {
    const flow = node('ol', '', 'workshop-flow');
    flow.setAttribute('aria-label', '设计流程');
    for (const step of assessment.flow) flow.append(node('li', step));
    const card = node('dl', '', 'design-impact');
    for (const [title, value] of [
      ['处理方式', routes[assessment.route]], ['推荐模块 ID', assessment.moduleId], ['推荐理由', assessment.reason],
      ...(assessment.timing ? [['推荐制作时机', assessment.timing]] : []),
      ['关联模块', assessment.related], ['保留内容', assessment.retain], ['资源', assessment.assets],
      ['数据', assessment.data], ['经济系统', assessment.economy], ['架构', assessment.architecture],
    ]) card.append(node('dt', title), node('dd', value || '无'));
    area.append(node('strong', '设计流程'), flow, node('strong', '影响范围'), card);
  }

  /** 逐项展示原稿或用户改写的全文，未勾选的选项不会变成已采纳项。 */
  function options(area, idea, editable) {
    const rows = [];
    if (editable) area.append(node('p', '勾选要采纳的设计，可直接改写全文。未勾选的选项将暂缓。', 'workshop-muted'));
    for (const option of idea.assessment.options) {
      const saved = idea.choices?.find((item) => item.id === option.id);
      const card = node('div', '', 'design-option');
      const text = saved?.adjustment || option.design;
      if (editable) {
        const check = node('input');
        check.type = 'checkbox';
        check.checked = saved?.decision === 'accepted';
        const heading = node('label');
        heading.append(check, node('strong', option.title));
        const field = node('textarea');
        field.rows = 3;
        field.maxLength = 2000;
        field.value = text;
        field.setAttribute('aria-label', '设计全文 · ' + option.title);
        rows.push({ option, check, field });
        card.append(heading, field);
      } else {
        const decision = saved ? (saved.decision === 'accepted' ? ' · 已采纳' : ' · 暂缓') : '';
        card.append(node('strong', option.title + decision), node('p', text));
      }
      card.append(node('p', option.reason, 'workshop-muted'));
      area.append(card);
    }
    return rows;
  }

  /** 以选项原顺序提交完整决定，只有已采纳且改写过的项目才携带新全文。 */
  function decision(area, idea, rows, modules, save) {
    const actions = node('div', '', 'design-row');
    const choices = Object.entries(destinations).filter(([value]) => rows.length || ['backlog', 'discarded'].includes(value));
    const destination = select('选择去向', choices);
    const after = select('选择等待的模块', modules.map((item) => [item.id, item.title + (item.complete ? '（已完成）' : '')]));
    after.hidden = true;
    destination.addEventListener('change', () => { after.hidden = destination.value !== 'after'; });
    actions.append(destination, after, button('保存决定', () => save(() => {
      const value = destination.value;
      if (!value) throw new Error('请选择设计去向。');
      if (value === 'after' && !after.value) throw new Error('请选择要等待的模块。');
      const selections = rows.map(({ option, check, field }) => {
        if (!check.checked) return { id: option.id, decision: 'deferred' };
        const text = field.value.trim();
        if (!text) throw new Error('请填写已采纳的设计全文。');
        return { id: option.id, decision: 'accepted', ...(text !== option.design && { adjustment: text }) };
      });
      if (!['backlog', 'discarded'].includes(value) && !selections.some((item) => item.decision === 'accepted')) {
        throw new Error('请至少勾选一项设计。');
      }
      return { action: 'decide', id: idea.id, choices: selections, destination: value,
        ...(value === 'after' && { afterModuleId: after.value }) };
    })));
    area.append(actions);
  }

  /** 一个项目独立维护读取版本、未提交文本和发送结果。 */
  function createPanel(context) {
    const { root } = context;
    const panel = node('fieldset', '', 'workshop-designs');
    panel.setAttribute('aria-label', '新增设计与设计清单');
    const bar = node('div', '', 'design-row');
    const status = node('p', '', 'workshop-notice');
    status.setAttribute('role', 'status');
    const editor = node('div', '', 'design-editor');
    const list = node('div', '', 'design-list');
    const add = button('＋ 新增设计', () => toggle(editor), true);
    const show = button('设计清单', () => toggle(list));
    const refresh = button('刷新清单', () => run(load));
    const delivered = new Map();
    const entries = new Map();
    let data, active, draft, pending;
    // 已存设计的文字交接使用专用空字段，永不读取新设计或阶段审阅中的附件。
    const empty = node('textarea');
    empty.hidden = true;
    empty.setAttribute('aria-label', '设计交接');
    empty.setAttribute('data-workshop-attachments', 'isolated');
    bar.append(add, show, refresh);
    panel.append(bar, status, editor, list, empty);
    root.replaceChildren(panel);

    /** 只接受当前项目仍然拥有的请求结果，避免切换项目后自动发送旧项目指令。 */
    function current() {
      return panels.get(root) === context && !panel.hidden;
    }

    /** 独立编辑器只能保存记录。宿主发送专用接口缺失时，仍可手动复制指令。 */
    function canSend() {
      const client = window.workshopCardClient;
      return !client?.localHost && typeof context.rawRequest === 'function'
        && (typeof client?.sendFeedback === 'function' || typeof client?.forward === 'function');
    }

    /** 以单个操作锁隔离快速重复点击，写入或发送失败时保留输入。 */
    async function run(action) {
      if (!current() || panel.disabled) return;
      panel.disabled = true;
      status.textContent = '';
      try { await action(); }
      catch (error) { status.textContent = error.message || '操作失败，请刷新清单后重试。'; }
      finally { panel.disabled = false; }
    }

    /** 折叠仅隐藏面板，原输入框及其独立附件仍保留。 */
    function display(target) {
      active = target;
      editor.hidden = target !== editor;
      list.hidden = target !== list;
      refresh.hidden = !target;
      add.setAttribute('aria-expanded', String(!editor.hidden));
      show.setAttribute('aria-expanded', String(!list.hidden));
      if (!target) status.textContent = '';
    }

    /** 首次展开时才读取，后续由用户主动刷新。 */
    function toggle(target) {
      return run(async () => {
        display(active === target ? undefined : target);
        if (active && !data) await load();
      });
    }

    /** 同项目切换工作项后，读写始终使用最新的定位信息。 */
    async function request(payload) {
      const name = payload ? 'save_workshop_design' : 'read_workshop_designs';
      const result = await context.callTool(name, { ...context.scope, ...(payload && { version: data.version, ...payload }) });
      if (!current()) return;
      data = result;
      return result;
    }

    /** 刷新只替换清单，不清空正在编辑的新设计。 */
    async function load() {
      status.textContent = '正在读取设计清单…';
      if (!await request()) return;
      status.textContent = '';
      renderList();
    }

    /** 保存去向与发送指令分为两次明确操作，重试发送不会重复写入决定。 */
    function save(build) {
      return run(async () => {
        const payload = build();
        const result = await request(payload);
        if (!result) return;
        delivered.delete(payload.id);
        renderList(payload.id);
        status.textContent = '已保存，尚未发送到对话。';
      });
    }

    /** 只转发服务端返回的交接指令，独立附件由现有客户端负责序列化与失败保留。 */
    async function send(idea, field = empty, extra = '') {
      const client = window.workshopCardClient;
      if (!canSend() || !idea.instruction) throw new Error('请在对话中继续。');
      const text = idea.instruction + (extra ? '\n\n用户补充说明：\n' + extra : '');
      status.textContent = '正在发送到对话…';
      try {
        const result = client.sendFeedback ? await client.sendFeedback(context.rawRequest, field, text)
          : await client.forward(context.rawRequest, { role: 'user', content: [{ type: 'text', text }], _workshopFeedbackOnly: true });
        if (result?.isError || result?.error) throw new Error('宿主未确认接收。');
      } catch (error) {
        throw new Error('文字已保存，发送未确认。请核对对话后再重试。' + (error.message || ''));
      }
      delivered.set(idea.id, idea.instruction);
      status.textContent = '已发送到对话。处理完成后，请刷新清单。';
    }

    /** 提供可手动选取的纯文本，即使剪贴板权限被拒也能继续交接。 */
    function handoff(area, idea) {
      if (!idea.instruction) return;
      const analyze = ['draft', 'review'].includes(idea.status);
      if (delivered.get(idea.id) === idea.instruction) {
        area.append(node('p', '已发送到对话，请等待处理后刷新清单。', 'workshop-muted'));
        if (analyze) area.append(button('补充或重新请求分析', () => {
          delivered.delete(idea.id);
          renderList(idea.id);
        }));
        return;
      }
      if (canSend()) {
        const title = { draft: '请求分析', review: '请求重新评估', now: '继续制作', design: '生成方案' }[idea.status];
        let field = empty;
        if (analyze) {
          field = node('textarea');
          field.rows = 2;
          field.maxLength = 2000;
          if (window.workshopCardClient.sendFeedback) field.setAttribute('data-workshop-attachments', 'isolated');
          area.append(label('补充说明（选填，仅随本次请求发送）', field));
        }
        area.append(button(title, () => run(async () => {
          await send(idea, field, analyze ? field.value.trim() : '');
          renderList(idea.id);
        }), true));
        return;
      }
      const instruction = node('code', idea.instruction);
      area.append(node('p', '请复制交接指令，回到对话发送。附件请在对话中另行添加。', 'workshop-muted'),
        instruction, button('复制交接指令', () => run(async () => {
          try { await window.navigator.clipboard.writeText(idea.instruction); }
          catch { throw new Error('无法访问剪贴板，请手动复制上方指令。'); }
          status.textContent = '已复制，请回到对话发送。';
        })));
    }

    /** 任意阶段可以浏览历史。过期评估必须先清除，不能直接提交制作。 */
    function entry(idea, opened) {
      const item = node('details');
      item.open = opened;
      const area = node('div', '', 'design-body');
      item.append(node('summary', idea.title + ' · ' + states[idea.status]), area);
      const source = [idea.source.title || idea.source.workItemId, idea.source.stageId].filter(Boolean);
      area.append(node('p', '来源 · ' + source.join(' / '), 'workshop-muted'));
      if (idea.description) area.append(node('p', idea.description));
      if (idea.previousSelection?.length) {
        const previous = node('details');
        previous.append(node('summary', '上次选择（仅供参考）'));
        for (const option of idea.previousSelection) previous.append(node('p', option.design));
        area.append(previous);
      }
      const review = idea.status === 'review' && !idea.stale;
      let rows = [];
      if (idea.assessment) {
        impact(area, idea.assessment);
        rows = options(area, idea, review);
      }
      if (['started', 'discarded'].includes(idea.status)) return item;
      if (pending?.id === idea.id) {
        area.append(button('查看待发送的设计', () => toggle(editor)));
        return item;
      }
      if (idea.stale) area.append(node('p', '项目已有变化，需要重新评估。', 'workshop-muted'));
      // 等待的模块已移除时，不可能再满足完成条件，只能清除过期排期重新评估。
      const missing = idea.status === 'after' && !data.modules.some((module) => module.id === idea.afterModuleId);
      if (idea.stale && (missing || ['draft', 'review', 'now', 'design'].includes(idea.status))) {
        area.append(button('清除过期评估并回到草稿', () => save(() => ({ action: 'reopen', id: idea.id }))));
      } else if (['backlog', 'next', 'after'].includes(idea.status)) {
        if (idea.status === 'after') {
          const target = data.modules.find((module) => module.id === idea.afterModuleId);
          area.append(node('p', (idea.ready ? '已完成 · ' : '等待完成 · ') + (target?.title || idea.afterModuleId)));
          if (!idea.ready) return item;
        }
        area.append(button('恢复设计', () => save(() => ({ action: 'resume', id: idea.id }))));
      } else {
        if (['draft', 'now', 'design'].includes(idea.status)) handoff(area, idea);
        if (review || idea.status === 'draft') decision(area, idea, rows, data.modules, save);
        if (review && idea.instruction) {
          const update = node('details');
          update.append(node('summary', '补充想法并重新评估'),
            node('p', '新评估将替换原有建议。请等分析完成后刷新清单，再保存决定。', 'workshop-muted'));
          handoff(update, idea);
          area.append(update);
        }
      }
      return item;
    }

    /** 清单重读时保留未变更条目的展开状态和选择草稿。 */
    function renderList(openId) {
      const next = [];
      for (const idea of data.ideas) {
        const previous = entries.get(idea.id);
        const key = JSON.stringify([idea, idea.status === 'draft' ? null : data.modules, pending?.id === idea.id, delivered.get(idea.id)]);
        const item = previous?.key === key ? previous.item : entry(idea, previous?.item.open);
        if (idea.id === openId) item.open = true;
        entries.set(idea.id, { key, item });
        next.push(item);
      }
      if (!next.length) next.push(node('p', '还没有设计，点击「＋ 新增设计」记录想法。', 'workshop-muted'));
      list.replaceChildren(...next);
    }

    /** 写入成功后固定记录身份。附件仅在本页等待用户发送，重试不重复创建记录。 */
    async function submit(analyze) {
      const { title, description, actions } = draft;
      const name = title.value.trim();
      const text = description.value.trim();
      if (!name || name.length > 80) throw new Error('请输入 1 至 80 个字的标题。');
      if (text.length > 2000) throw new Error('想法请控制在 2000 个字以内。');
      if (!data) await load();
      if (!current()) return;
      const result = await request({ action: 'create', title: name, description: text });
      if (!result) return;
      const attached = draft.attachments && window.workshopCardClient.hasAttachments?.(description);
      if (analyze || attached) {
        pending = { id: result.id, instruction: result.instruction };
        title.readOnly = description.readOnly = true;
        actions.replaceChildren(button(analyze ? '重试发送' : '发送并请求分析', () => run(sendPending), true),
          button('仅保留文字，清空附件', finish));
        renderList(result.id);
        status.textContent = '只保存了文字，附件仍在本页。';
        if (analyze) await sendPending();
      } else finish();
    }

    /** 附件绑定原始输入框。失败时不换节点，发送成功后才允许开始下一份设计。 */
    async function sendPending() {
      await send(pending, draft.description);
      finish();
    }

    /** 清空本次输入与附件的引用，并定位刚保存的清单项。 */
    function finish() {
      const id = pending?.id || data.id;
      pending = undefined;
      compose();
      display(list);
      renderList(id);
      if (!delivered.has(id)) status.textContent = '草稿文字已保存。';
    }

    /** 只有支持独立附件的对话宿主才启用文件选择与粘贴。 */
    function compose() {
      const title = node('input');
      title.type = 'text';
      title.maxLength = 80;
      title.required = true;
      const description = node('textarea');
      description.maxLength = 2000;
      description.rows = 3;
      const actions = node('div', '', 'design-row');
      const available = canSend();
      const attachments = available && typeof window.workshopCardClient.sendFeedback === 'function';
      if (attachments) description.setAttribute('data-workshop-attachments', 'isolated');
      const hint = attachments ? '可添加或粘贴附件。草稿只保存文字，附件仅随分析请求发送。'
        : available ? '草稿只保存文字。' : '可保存文字，随后复制交接指令到对话中请求分析。';
      if (available) actions.append(button('保存并请求分析', () => run(() => submit(true)), true));
      actions.append(button('保存为草稿', () => run(() => submit(false))));
      editor.replaceChildren(label('标题', title), label('想法（选填）', description), node('p', hint, 'workshop-muted'), actions);
      draft = { title, description, actions, attachments };
    }

    compose();
    display();
    return panel;
  }

  /** 同一项目的常规刷新只更新工具与定位，避免重挂载时丢失独立附件或已输入内容。 */
  window.mountWorkshopDesigns = function mountWorkshopDesigns({ root, callTool, rawRequest, projectPath, snapshot }) {
    if (!root) return;
    const current = snapshot.current;
    let context = panels.get(root);
    if (!current) {
      if (context) context.panel.hidden = true;
      return;
    }
    const scope = { projectPath, projectId: current.projectId, workItemPath: current.path };
    if (context && context.scope.projectPath === projectPath && context.scope.projectId === current.projectId) {
      Object.assign(context, { scope, callTool, rawRequest });
      context.panel.hidden = false;
      return;
    }
    context = { root, scope, callTool, rawRequest };
    panels.set(root, context);
    context.panel = createPanel(context);
  };
})();
