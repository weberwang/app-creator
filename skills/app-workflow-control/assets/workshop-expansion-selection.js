/** 阶段 2.5 的选择只由草稿或已确认决定恢复，浏览图谱不会写入选择。 */
(() => {
  'use strict';

  /** 两种首版去向都要检查依赖、互斥与核心流程变更。 */
  function included(scope) {
    return scope === 'required' || scope === 'optional';
  }

  /** 以设计编号关联草稿和图，提案改序后也能独立恢复去向与全文。 */
  window.createExpansionSelection = function createExpansionSelection({ proposal, draft, decision, graphs }) {
    const edits = new Map((decision?.choices || draft?.edits || []).map(edit => [edit.id, edit]));
    const index = new Map(graphs.map(graph => [graph.id, graph]));
    const history = [];
    let chosen = decision?.plan || draft?.plan;
    const rows = proposal.items.map(item => {
      const edit = edits.get(item.id);
      const value = edit?.adjustment ?? item.design;
      return { item, value, adjusted: value.trim() !== item.design, explicit: Boolean(edit?.scope),
        scope: edit?.scope || item.plans[chosen || proposal.recommended], children: [] };
    });
    const byId = new Map(rows.map(row => [row.item.id, row]));
    for (const row of rows) byId.get(row.item.branch.parentId)?.children.push(row);

    /** 深树按操作即时展开，避免预先复制所有祖先的后代清单。 */
    function branch(row) {
      const entries = [row];
      for (let i = 0; i < entries.length; i++) {
        for (const child of entries[i].children) entries.push(child);
      }
      return entries;
    }

    /** 只保存受本次操作影响的内容，连续输入按一次编辑撤销。 */
    function checkpoint(entries) {
      const previous = chosen;
      const saved = entries.map(({ item, scope, explicit, adjusted, value }) => [byId.get(item.id), { scope, explicit, adjusted, value }]);
      history.push(() => {
        chosen = previous;
        for (const [row, snapshot] of saved) Object.assign(row, snapshot);
      });
      if (history.length > 20) history.shift();
    }

    /** 方案只填充未作决定的部分，改写项若跨档会改变去向则显式固定原选择。 */
    function apply(plan) {
      checkpoint(rows);
      chosen = plan;
      for (const row of rows) {
        if (row.explicit) continue;
        if (row.adjusted && row.scope !== row.item.plans[plan]) row.explicit = true;
        else row.scope = row.item.plans[plan];
      }
    }

    /** 仅显式操作允许改动单项或整个分支，取消自定去向后跟随基础版。 */
    function change(entries, scope) {
      checkpoint(entries);
      for (const row of entries) {
        row.scope = scope || row.item.plans[chosen || proposal.recommended];
        row.explicit = Boolean(scope);
      }
    }

    /** 草稿允许临时清空，确认前再要求完整设计。 */
    function write(row, value, start) {
      if (start) checkpoint([row]);
      row.value = value;
      row.adjusted = value.trim() !== row.item.design;
    }

    /** 冲突必须由用户主动解决，提示中的两端均可直接定位。 */
    function conflicts() {
      const issues = [];
      for (const row of rows) {
        const { item, scope } = row;
        if (scope !== 'reject' && !row.value.trim()) {
          issues.push({ row, message: '请填写「' + item.title + '」的设计全文。' });
        }
        if (!included(scope)) continue;
        for (const id of item.requires) {
          const other = byId.get(id);
          if (other.scope === 'required' || (scope === 'optional' && other.scope === 'optional')) continue;
          const needed = scope === 'optional' ? '纳入首版或设为首版可选' : '纳入首版必做';
          issues.push({ row, other, message: '「' + item.title + '」依赖「' + other.item.title + '」，请将后者' + needed + '。' });
        }
        for (const { type, to } of item.relations) {
          if (type !== 'exclusive') continue;
          const other = byId.get(to);
          if (included(other.scope)) issues.push({ row, other,
            message: '「' + item.title + '」与「' + other.item.title + '」互斥，请仅保留一项在首版。' });
        }
      }
      return issues;
    }

    /** 即使暂时排除某项，也在草稿里保留其改写，便于重新采用。 */
    function collectDraft() {
      const edits = [];
      for (const { item, explicit, scope, adjusted, value } of rows) {
        if (explicit || adjusted) edits.push({ id: item.id, ...(explicit && { scope }), ...(adjusted && { adjustment: value }) });
      }
      return { ...(chosen && { plan: chosen }), edits };
    }

    /** 最终交付必须按当前提案排序，并且拒绝项不带临时文字。 */
    function choices() {
      return rows.map(({ item, scope, value, adjusted }) => ({
        id: item.id, scope, ...(scope !== 'reject' && adjusted && { adjustment: value.trim() }),
      }));
    }

    /** 相对用户当前首版标注增减，后续和预留之间的变化不计入新增。 */
    function difference(row, plan) {
      const next = row.item.plans[plan];
      if (included(row.scope) !== included(next)) return included(next) ? 'add' : 'remove';
      if (included(next) && next !== row.scope) return 'change';
    }

    /** 实际首版复用三档图的分组算法，避免排除父项时吞掉仍被选中的子项。 */
    function mine() {
      return window.expansionPlan(proposal, { id: 'mine', title: '我的选择', summary: '查看已纳入首版的设计与联动。' },
        new Map(rows.map(row => [row.item.id, row.scope])));
    }

    /** 方案图补上被精简的方向，节点跨图展开时沿用相同的对比基准。 */
    function project(id, preview) {
      const source = id === 'mine' ? mine() : index.get(id);
      const rewritten = byId.get(source.itemId)?.adjusted;
      const nodes = rewritten ? source.nodes.filter(entry => entry.itemId) : [...source.nodes];
      const edges = [...source.edges];
      const deltas = new Map();
      const changedSystems = new Set(rows.filter(row => row.adjusted).map(row => 'system:' + row.item.systemId));
      const changedGroups = new Set();
      if (preview) {
        for (const row of rows) {
          const delta = difference(row, preview);
          if (delta) deltas.set(row.item.id, delta);
        }
      }
      if (preview && id === preview) {
        const actual = mine();
        const existing = new Set(nodes.map(node => node.id));
        const removed = new Set();
        for (const node of actual.nodes) {
          if (node.itemIds?.some(key => deltas.has(key))) changedGroups.add(node.itemId);
          // 仅补回真正减少的项。已有子项可能只是随新入选父项合并进同一方向。
          if (deltas.get(node.itemId) !== 'remove' || existing.has(node.id)) continue;
          removed.add(node.id);
          nodes.push(node);
        }
        for (const edge of actual.edges) {
          if (existing.has(edge.from) && removed.has(edge.to)) edges.push({ ...edge, label: '减少' });
        }
      }
      const invalid = new Set();
      const projected = nodes.map(node => {
        const row = byId.get(node.itemId);
        if (changedSystems.has(node.id)) {
          invalid.add(node.id);
          return { ...node, invalid: true };
        }
        if (!row) return node;
        const ids = node.itemIds || [node.itemId];
        const stale = ids.some(id => byId.get(id)?.adjusted);
        const delta = deltas.get(node.itemId) || (changedGroups.has(node.itemId) || ids.some(id => deltas.has(id)) ? 'change' : undefined);
        if (stale) invalid.add(node.id);
        // 初次浏览可看到推荐范围，只有主动选档或逐项操作后才出现“已选”。
        return { ...node, scope: preview ? row.item.plans[preview] : row.scope,
          selected: Boolean(chosen || row.explicit || row.adjusted) && included(row.scope),
          recommended: included(row.item.plans[proposal.recommended]), delta, invalid: stale };
      });
      // 自定义正文不再沿用原来的业务传递关系，仍允许从节点进入下级。
      const available = new Set(nodes.map(node => node.id));
      const links = edges.filter(edge => available.has(edge.from) && available.has(edge.to) &&
        (source.kind === 'overview' || ['拓展', '衍生'].includes(edge.label) || (!invalid.has(edge.from) && !invalid.has(edge.to))));
      return { graph: { ...source, nodes: projected, edges: links,
        ...(rewritten && { value: '设计已改写，原路径待重新评估。' }) }, deltas };
    }

    return {
      rows, byId, index, branch, change, apply, write, collectDraft, choices, conflicts, included, project,
      /** 用户未应用过方案时，以提案当前推荐档作为默认值。 */
      get plan() { return chosen || proposal.recommended; },
      /** 仅当前会话内提供操作撤销。 */
      get canUndo() { return Boolean(history.length); },
      /** 恢复改动前的去向、全文和基础档。 */
      undo() { history.pop()?.(); },
    };
  };
})();
