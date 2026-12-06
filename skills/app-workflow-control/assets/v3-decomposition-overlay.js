'use strict';

/** 在原设计图上显示可选择的拆解编号，并保持区域与原图坐标一致。 */
function createV3DecompositionOverlay({ root, onSelect }) {
  const nodes = new Map();

  /** 创建独立区域框与按钮，避免透明区域拦截其他编号。 */
  function createNodes(id) {
    const bounds = document.createElement('div');
    bounds.className = 'v3-source-bounds';
    bounds.setAttribute('aria-hidden', 'true');
    bounds.style.pointerEvents = 'none';

    const marker = document.createElement('button');
    marker.type = 'button';
    marker.className = 'v3-source-marker';
    marker.style.pointerEvents = 'auto';
    marker.setAttribute('data-workshop-preview-control', '');
    marker.addEventListener('click', () => onSelect(id));
    root.append(bounds, marker);
    return { bounds, marker };
  }

  /** 忽略尚无有效范围的条目，避免生成无法定位的交互控件。 */
  function hasBounds(entry) {
    const rect = entry.bounds;
    return rect && [rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)
      && rect.width > 0 && rect.height > 0;
  }

  return {
    /** 仅更新已有节点的属性，选择和输入变更时保留键盘焦点。 */
    render({ canvas, entries, selectedId, visible, showDeleted = false }) {
      const ready = visible && Number.isFinite(canvas?.width) && canvas.width > 0
        && Number.isFinite(canvas?.height) && canvas.height > 0;
      root.hidden = !ready;
      if (!ready) return;

      // 待删除的编号保留在原位，用户随时可以从同一个入口撤销。
      const visibleEntries = entries.filter((entry) => (showDeleted || !entry.deleted) && hasBounds(entry));
      const activeIds = new Set(visibleEntries.map(({ id }) => id));
      for (const [id, pair] of nodes) {
        if (activeIds.has(id)) continue;
        pair.bounds.remove();
        pair.marker.remove();
        nodes.delete(id);
      }

      const markerPositions = new Map();
      for (const entry of visibleEntries) {
        const pair = nodes.get(entry.id) ?? createNodes(entry.id);
        nodes.set(entry.id, pair);
        const rect = entry.bounds;
        const left = 100 * rect.x / canvas.width;
        const top = 100 * rect.y / canvas.height;
        pair.bounds.style.left = `${left}%`;
        pair.bounds.style.top = `${top}%`;
        pair.bounds.style.width = `${100 * rect.width / canvas.width}%`;
        pair.bounds.style.height = `${100 * rect.height / canvas.height}%`;
        pair.bounds.hidden = Boolean(entry.deleted);
        pair.bounds.classList.toggle('selected', entry.id === selectedId);

        // 同一角点的编号错开放置，原区域框仍严格保留设计坐标。
        const position = `${rect.x},${rect.y}`;
        const count = markerPositions.get(position) ?? 0;
        markerPositions.set(position, count + 1);
        const direction = left > 90 ? -1 : 1;
        const offsetX = (left > 90 ? -26 : 0) + direction * (count % 3) * 26;
        const offsetY = (top > 90 ? -26 : 0) + Math.floor(count / 3) * (top > 90 ? -26 : 26);
        pair.marker.style.left = `${left}%`;
        pair.marker.style.top = `${top}%`;
        pair.marker.style.transform = `translate(${offsetX}px, ${offsetY}px)`;
        pair.marker.textContent = String(entry.number);
        pair.marker.setAttribute('aria-label', `${entry.number} ${entry.title}${entry.deleted ? '，待删除' : ''}`);
        pair.marker.setAttribute('aria-pressed', String(entry.id === selectedId));
        pair.marker.classList.toggle('selected', entry.id === selectedId);
        pair.marker.classList.toggle('deleted', Boolean(entry.deleted));
      }
    },
  };
}
