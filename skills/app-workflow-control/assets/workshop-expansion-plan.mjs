/** 图上只取首句短语。编号和结构化材料留在原稿，截短时按码点保留完整汉字。 */
export function graphCaption(text, fallback, limit = 24) {
  const sentence = text?.split(/[。！？!?；;\r\n\u2028\u2029{}[\]<>]/u, 1)[0] ?? '';
  const phrase = sentence.replace(/[A-Za-z_][A-Za-z0-9_.-]*/gu, '')
    .replace(/（\s*）|\(\s*\)/gu, '').replace(/\s+/gu, ' ').trim();
  if (!/\p{Script=Han}/u.test(phrase)) return fallback;
  const points = Array.from(phrase);
  if (points.length <= limit) return phrase;
  const start = points.slice(0, limit - 1).join('');
  return start.replace(/[，、,：:][^，、,：:]{0,6}$/u, '') + '…';
}

/** 方向详情和裁剪后的跨方向连线共用同一套业务含义。 */
export function relationLabel(type) {
  return { optional: '可选联动', alternative: '替代', exclusive: '互斥', feedback: '反馈' }[type];
}

/** 从上往下只传递首个入选方向。上级被排除不等于其衍生设计也必须放弃。 */
function groupSelections(items, scopes) {
  const children = new Map();
  const ids = new Set(items.map(item => item.id));
  for (const item of items) {
    const parent = ids.has(item.branch.parentId) ? item.branch.parentId : undefined;
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(item);
  }
  const groups = new Map();
  const owner = new Map();
  const pending = (children.get(undefined) ?? []).map(item => ({ item }));
  // 顺序扫描队列，不随分支深度消耗调用栈，也不因反复移除队首而退化。
  for (const entry of pending) {
    const { item } = entry;
    let group = entry.group;
    const scope = scopes.get(item.id);
    if (scope === 'required' || scope === 'optional') {
      if (!group) {
        group = { item, itemIds: [], required: 0, optional: 0 };
        groups.set(item.id, group);
      }
      group[scope]++;
      group.itemIds.push(item.id);
      owner.set(item.id, group.item.id);
    }
    for (const child of children.get(item.id) ?? []) pending.push({ item: child, group });
  }
  return { groups, owner };
}

/** 推荐档位和编辑中的个人选择均按实际去向绘图，未入选设计不进入图或关联。 */
export function expansionPlan(space, plan, scopes) {
  const { groups, owner } = groupSelections(space.items, scopes);
  const nodes = space.flow.map((step, i) => ({
    id: 'flow:' + i, kind: 'existing', label: graphCaption(step, '原有步骤'), existing: true,
  }));
  const edges = nodes.slice(1).map(({ id }, i) => ({ from: nodes[i].id, to: id, label: '继续' }));
  for (const { item, itemIds, required, optional } of groups.values()) {
    const id = 'item:' + item.id;
    const detail = [required && '必做 ' + required + ' 项', optional && '可选 ' + optional + ' 项'].filter(Boolean).join(' · ');
    nodes.push({ id, kind: 'item', label: graphCaption(item.title, '拓展方向'), itemId: item.id,
      itemIds, open: 'direction:' + item.id, detail });
    edges.push({ from: 'flow:0', to: id, label: scopes.get(item.id) === 'required' ? '必做' : '可选' });
  }
  const seen = new Set();
  /** 只保留跨组关系。已合并的子项在方向图内仍可逐层查看。 */
  function connect(source, target, label, feedback = false) {
    const from = owner.get(source);
    const to = owner.get(target);
    if (!from || !to || from === to) return;
    const key = from + ':' + to + ':' + label;
    if (seen.has(key)) return;
    seen.add(key);
    edges.push({ from: 'item:' + from, to: 'item:' + to, label, ...(feedback && { feedback }) });
  }
  const itemIds = [];
  for (const item of space.items) {
    if (!owner.has(item.id)) continue;
    itemIds.push(item.id);
    for (const dependency of item.requires) connect(dependency, item.id, '前置');
    for (const { type, to } of item.relations) connect(item.id, to, relationLabel(type), type === 'feedback');
  }
  return { id: plan.id, kind: 'plan', title: graphCaption(plan.title, '首版方案'),
    value: graphCaption(plan.summary, '保留原有体验路径', 56), nodes, edges, itemIds };
}
