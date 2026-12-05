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
function createWorkshopEntityReview(submitAction) {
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
  const additionDrafts = new Map();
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
  addForm.addEventListener('submit', (event) => {
    event.preventDefault();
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
      renderWorkshopReviewMarkdown(description, entity?.descriptionHtml, entity?.description || '');
      description.hidden = !entity?.description;
      remove.hidden = frozen || Boolean(pending);
      revert.hidden = frozen || !pending?.id;
      revert.disabled = busy || frozen;
      note.textContent = pending?.operation === 'delete' ? '实体待删除'
        : pending ? `实体修改待回写：${pending.description || ''}` : '';
      note.hidden = !note.textContent;
      syncDelete({ entity, busy, frozen, fieldDrafts });
      const fields = entity?.fields ?? [];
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
    const note = document.createElement('span');
    note.className = 'field-note';
    note.textContent = change.action === 'delete' ? '删除待回写' : `修改待回写：${change.description || ''}`;
    meaning.append(note);
    if (change.requestId && !frozen) group.append(fieldButton('撤销', label, busy, () => {
      void submitAction('cancel_request', { requestId: change.requestId });
    }));
  }
  actions.append(group);
  row.append(name, type, meaning, actions);
  return row;
}
