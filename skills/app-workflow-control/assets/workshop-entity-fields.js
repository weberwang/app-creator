'use strict';

/** 构造带属性名的按钮，方便键盘和读屏操作。 */
function fieldButton(label, name, disabled, onClick) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.setAttribute('aria-label', `${label}属性 ${name}`);
  button.disabled = disabled;
  button.addEventListener('click', onClick);
  return button;
}

/** 草稿只约束当前仍存在的字段，实体刷新或删除后不会被旧草稿阻塞。 */
function workshopEntityHasFieldDraft(entity, drafts) {
  return entity.fields?.some(({ id }) => {
    const draft = drafts.get(JSON.stringify([entity.key, id]));
    return draft && draft.description !== draft.original;
  });
}

/** 各阶段共用属性表及表外的新增、删除入口，保存方式由宿主注入。 */
function createWorkshopEntityReview(submitAction, { deletionPlans = false } = {}) {
  const visual = document.getElementById('entity-visual');
  const description = document.getElementById('entity-description');
  const table = document.getElementById('entity-field-table');
  const rows = document.getElementById('fields');
  const emptyFields = document.getElementById('empty-fields');
  const detachedRequests = document.getElementById('detached-field-requests');
  const add = document.getElementById('field-add');
  const addForm = document.getElementById('field-add-form');
  const addInput = document.getElementById('field-add-description');
  const saveAddition = document.getElementById('field-add-save');
  const cancelAddition = document.getElementById('field-add-cancel');
  const remove = document.getElementById('entity-delete');
  const revert = document.getElementById('entity-revert');
  const note = document.getElementById('entity-change-note');
  const planSection = document.getElementById('entity-deletion-plan');
  const impactVisual = document.getElementById('entity-impact-visual');
  const additionDrafts = new Map();
  const deletionDrafts = new Map();
  let current;
  let renderCard;
  let updateDraftStatus;

  /** 切换实体时草稿随实体保留，保存成功才清除。 */
  function hasAdditionDraft(entity) {
    return Boolean(additionDrafts.get(entity?.key)?.trim());
  }

  add.addEventListener('click', () => {
    if (!current || add.disabled || add.hidden) return;
    additionDrafts.set(current.key, '');
    renderCard();
    addInput.focus?.();
  });
  addInput.addEventListener('input', () => {
    if (!current || addInput.disabled || addForm.hidden) return;
    additionDrafts.set(current.key, addInput.value);
    saveAddition.disabled = !hasAdditionDraft(current);
    updateDraftStatus();
  });
  // 内嵌卡片的沙箱会拦截原生表单提交，按钮激活时直接交给宿主保存。
  saveAddition.addEventListener('click', () => {
    if (!current || addForm.hidden || saveAddition.disabled) return;
    const { key } = current;
    const description = additionDrafts.get(key)?.trim();
    if (!description) return;
    void submitAction('add_field', { description }, () => { additionDrafts.delete(key); });
  });
  cancelAddition.addEventListener('click', () => {
    if (!current || addForm.hidden || cancelAddition.disabled) return;
    additionDrafts.delete(current.key);
    renderCard();
    if (!add.hidden) add.focus?.();
  });

  remove.addEventListener('click', () => {
    if (current && !remove.disabled) void submitAction('delete_entity', {});
  });
  revert.addEventListener('click', () => {
    const requestId = current?.pendingEntityChange?.id;
    if (requestId && !revert.disabled) void submitAction('cancel_request', { requestId });
  });

  /** 输入时只同步删除入口，避免整表重建打断输入。 */
  function syncDelete({ entity, busy, frozen, fieldDrafts }) {
    remove.disabled = busy || frozen || !entity || Boolean(entity.pendingEntityChange)
      || Boolean(entity.pendingFieldChanges?.length) || Boolean(workshopEntityHasFieldDraft(entity, fieldDrafts))
      || hasAdditionDraft(entity);
  }

  /** 每个版本默认保留全部功能，跨标签切换只保留当前计划的勾选。 */
  function renderDeletionPlan(entity, pending, busy, frozen) {
    impactVisual.hidden = true;
    impactVisual.replaceChildren();
    planSection.replaceChildren();
    planSection.hidden = !deletionPlans || pending?.operation !== 'delete';
    if (planSection.hidden) return;
    const plan = pending.deletionPlan;
    const notice = document.createElement('p');
    if (!plan || plan.stale) {
      notice.textContent = plan?.stale ? '删除影响计划已失效，请点击卡底「确认审阅」重新分析。实体在回写前保留。'
        : '请点击卡底「确认审阅」请求分析删除影响。实体在计划批准和回写前保留。';
      planSection.append(notice);
      return;
    }
    // 只绘制当前有效计划的影响，勾选和提交仍以版本绑定的原清单为准。
    const impacts = Array.isArray(plan.impacts) ? plan.impacts : [];
    if (impacts.length || plan.noImpactReason) {
      window.workshopReviewVisual?.render(impactVisual, {
        title: entity.name || entity.key, kind: '删除影响', text: plan.noImpactReason,
        items: impacts.map((impact) => ({
          title: impact.function, description: impact.takeover, children: [impact.design, impact.acceptance],
        })),
      });
    }
    const approved = Boolean(plan.approval);
    notice.textContent = approved ? '删除影响计划已确认，等待执行回写。'
      : '请核对删除影响。默认保留所有功能，只有主动勾选才会取消对应功能。';
    planSection.append(notice);
    const draftKey = JSON.stringify([entity.key, pending.id, plan.version]);
    if (!deletionDrafts.has(draftKey)) deletionDrafts.set(draftKey, new Set());
    const selected = deletionDrafts.get(draftKey);
    if (plan.noImpactReason) {
      const reason = document.createElement('div');
      reason.textContent = `无影响说明：${plan.noImpactReason}`;
      window.workshopReviewVisual?.compact(reason, '查看无影响说明');
      planSection.append(reason);
    }
    const list = document.createElement('ul');
    for (const impact of impacts) {
      const item = document.createElement('li');
      for (const [label, value] of [['功能', impact.function], ['影响设计', impact.design],
        ['影响验收', impact.acceptance], ['接手方式', impact.takeover]]) {
        const text = document.createElement('div');
        text.className = 'field-note';
        text.textContent = `${label}：${value || '未说明'}`;
        // 勾选会取消功能，功能名称和复选框必须始终可见。
        if (label !== '功能') window.workshopReviewVisual?.compact(text, '查看' + label);
        item.append(text);
      }
      const label = document.createElement('label');
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = approved ? (plan.approval.cancelImpactIds || []).includes(impact.id) : selected.has(impact.id);
      checkbox.disabled = busy || frozen || approved;
      checkbox.addEventListener('change', () => {
        if (checkbox.checked) selected.add(impact.id);
        else selected.delete(impact.id);
      });
      const caption = document.createElement('span');
      caption.textContent = '取消此功能及对应设计和验收';
      label.append(checkbox, caption);
      item.append(label);
      list.append(item);
    }
    if (impacts.length) planSection.append(list);
    if (!approved) {
      const confirm = document.createElement('button');
      confirm.type = 'button';
      confirm.textContent = '确认审阅';
      confirm.title = '确认当前实体的删除影响计划';
      confirm.disabled = busy || frozen;
      confirm.addEventListener('click', () => {
        void submitAction('approve_entity_deletion', { requestId: pending.id, planVersion: plan.version,
          cancelImpactIds: [...selected] }, () => deletionDrafts.delete(draftKey));
      });
      planSection.append(confirm);
    }
  }

  return {
    syncDelete,
    hasAdditionDraft,
    /** 确认前检查所有实体，避免遗漏切换标签时留下的新增说明。 */
    hasPendingAdditionDraft() { return [...additionDrafts.values()].some((draft) => draft.trim()); },
    /** 待删除的实体保留当前定义，便于在回写前撤销或核对。 */
    render({ entity, busy, frozen, fieldDrafts, ...options }) {
      current = entity;
      renderCard = options.onRender;
      updateDraftStatus = options.onDraftInput;
      const pending = entity?.pendingEntityChange;
      const adding = additionDrafts.has(entity?.key);
      add.hidden = !entity || frozen || Boolean(pending) || adding;
      add.disabled = busy;
      addForm.hidden = frozen || !adding;
      addInput.value = additionDrafts.get(entity?.key) ?? '';
      addInput.disabled = busy || Boolean(pending);
      saveAddition.disabled = addInput.disabled || !hasAdditionDraft(entity);
      cancelAddition.disabled = busy;
      // 阶段 3 和单独实体卡共用一份当前定义，未提交草稿不应提前成为图中的事实。
      const fields = entity?.fields ?? [];
      visual.hidden = !entity || !window.workshopReviewVisual;
      if (!visual.hidden) {
        window.workshopReviewVisual.render(visual, {
          title: entity.name || entity.key, kind: '数据实体', text: entity.description,
          items: fields.length ? fields.map((field) => ({
            title: field.name || field.id, description: [field.type, field.meaning].filter(Boolean).join(' · '),
          })) : [{ title: '暂无属性', description: entity.description }],
        });
      }
      renderWorkshopReviewMarkdown(description, entity?.descriptionHtml, entity?.description || '');
      description.hidden = !entity?.description;
      if (entity?.description) window.workshopReviewVisual?.compact(description, '查看实体说明');
      remove.hidden = frozen || Boolean(pending);
      revert.hidden = frozen || !pending?.id;
      revert.disabled = busy || frozen;
      note.textContent = pending?.operation === 'delete' ? '实体待删除'
        : pending ? `实体修改待回写：${pending.description || ''}` : '';
      note.hidden = !note.textContent;
      if (pending?.description) window.workshopReviewVisual?.compact(note, '查看待回写的实体修改');
      renderDeletionPlan(entity, pending, busy, frozen);
      syncDelete({ entity, busy, frozen, fieldDrafts });
      table.hidden = fields.length === 0;
      emptyFields.hidden = fields.length > 0;
      rows.replaceChildren(...fields.map((field) => renderWorkshopEntityFieldRow({
        field, entity, busy, frozen, fieldDrafts, submitAction, ...options,
      })));
      renderDetachedFieldRequests(detachedRequests, entity, busy, frozen, submitAction);
    },
  };
}

/** 新增属性没有现有行，回写结清前在表格下方显示请求并提供撤销。 */
function renderDetachedFieldRequests(list, entity, busy, frozen, submitAction) {
  const fieldIds = new Set(entity?.fields?.map(({ id }) => id));
  const requests = (entity?.pendingFieldChanges ?? []).filter(({ fieldId }) => !fieldIds.has(fieldId));
  list.hidden = requests.length === 0;
  list.replaceChildren(...requests.map(({ action, fieldId, requestId, description }) => {
    const item = document.createElement('li');
    item.textContent = action === 'add' ? `新增属性待回写：${description}`
      : `属性 ${fieldId} ${action === 'delete' ? '删除待回写' : '修改待回写'}`;
    if (action === 'add') window.workshopReviewVisual?.compact(item, '查看待回写的新增属性');
    if (requestId && !frozen) item.append(fieldButton('撤销', fieldId || '新增请求', busy, () => {
      void submitAction('cancel_request', { requestId });
    }));
    return item;
  }));
}

/** 行内编辑只提交指定字段，父级待删除时保留表格供回写前核对。 */
function renderWorkshopEntityFieldRow({
  field, entity, frozen, busy, fieldDrafts, editingFields, onRender, onDraftInput, submitAction, showNotice,
}) {
  const row = document.createElement('tr');
  const name = document.createElement('th');
  name.setAttribute('scope', 'row');
  const label = field.name || field.id;
  name.textContent = label;
  const type = document.createElement('td');
  type.className = 'field-type';
  type.textContent = field.type || '未填写';
  const meaning = document.createElement('td');
  meaning.className = 'field-meaning';
  const actions = document.createElement('td');
  const group = document.createElement('div');
  group.className = 'row-actions';
  const change = entity.pendingFieldChanges?.find((item) => item.fieldId === field.id);
  const key = JSON.stringify([entity.key, field.id]);
  const draft = fieldDrafts.get(key);
  const stale = Boolean(draft && draft.sha256 !== entity.sha256);
  const disabled = busy || frozen;
  if (!frozen && !change && !entity.pendingEntityChange && editingFields.get(entity.key) === field.id && draft) {
    const input = document.createElement('textarea');
    input.setAttribute('data-workshop-attachments', '');
    input.setAttribute('aria-label', `${label}的说明`);
    input.value = draft.description;
    input.disabled = disabled;
    input.addEventListener('input', () => {
      draft.description = input.value;
      onDraftInput();
    });
    meaning.append(input);
    if (stale) {
      const note = document.createElement('span');
      note.className = 'field-note';
      note.textContent = '实体已更新，请核对后基于当前版本继续编辑。';
      meaning.append(note);
      group.append(fieldButton('使用当前版本', label, disabled, () => {
        draft.sha256 = entity.sha256;
        draft.original = field.meaning || '';
        onRender();
      }));
    }
    group.append(fieldButton('保存', label, disabled || stale, () => {
      if (!draft.description.trim()) return showNotice('属性说明不能为空。', true);
      if (draft.description.trim() === draft.original.trim()) return showNotice('属性说明尚未修改。', true);
      void submitAction('edit_field', { fieldId: field.id, description: draft.description }, () => {
        fieldDrafts.delete(key);
        editingFields.delete(entity.key);
      });
    }));
    group.append(fieldButton('取消', label, busy, () => {
      fieldDrafts.delete(key);
      editingFields.delete(entity.key);
      onRender();
    }));
  } else {
    renderWorkshopReviewMarkdown(meaning, field.meaningHtml, field.meaning || '未填写');
    window.workshopReviewVisual?.compact(meaning, '查看属性说明');
    if (draft && draft.description !== draft.original) {
      const note = document.createElement('span');
      note.className = 'field-note';
      note.textContent = '有未提交草稿';
      meaning.append(note);
    }
    if (!frozen && !change && !entity.pendingEntityChange) {
      group.append(fieldButton('修改', label, busy, () => {
        if (!fieldDrafts.has(key)) {
          const original = field.meaning || '';
          fieldDrafts.set(key, { original, description: original, sha256: entity.sha256 });
        }
        editingFields.set(entity.key, field.id);
        onRender();
      }));
      group.append(fieldButton('删除', label, busy, () => {
        void submitAction('delete_field', { fieldId: field.id }, () => { fieldDrafts.delete(key); });
      }));
    }
  }
  if (change) {
    const note = document.createElement('div');
    note.className = 'field-note';
    note.textContent = change.action === 'delete' ? '删除待回写' : `修改待回写：${change.description || ''}`;
    window.workshopReviewVisual?.compact(note, '查看待回写的属性修改');
    meaning.append(note);
    if (change.requestId && !frozen) group.append(fieldButton('撤销', label, busy, () => {
      void submitAction('cancel_request', { requestId: change.requestId });
    }));
  }
  actions.append(group);
  row.append(name, type, meaning, actions);
  return row;
}
