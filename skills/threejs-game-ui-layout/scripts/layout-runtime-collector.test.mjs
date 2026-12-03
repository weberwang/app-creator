import assert from "node:assert/strict";
import test from "node:test";
import { collectLayoutRuntimeSnapshots, createDomLayoutBinding } from "./layout-runtime-collector.mjs";

const VIEWPORT = { x: 0, y: 0, width: 200, height: 100 };
const SAFE_AREA = { x: 0, y: 10, width: 200, height: 80 };

/** 构造只含实际批次事实的测试上下文。 */
function batch(revision = 4, id = "batch-1") {
  return {
    schema: "threejs-layout-runtime/1",
    batch_id: id,
    viewport_revision: revision,
    scene_id: "scene-main",
    state_id: "default",
    candidate_id: "candidate-a",
    coordinate_space: "layout-logical-px",
    viewport_bounds: structuredClone(VIEWPORT),
    safe_area_bounds: structuredClone(SAFE_AREA),
  };
}

/** 构造只从实际渲染组件读取的快照回调。 */
function binding(id, parentId, referenceId, bounds, extras = {}) {
  return {
    layout_node_id: id,
    readSnapshot: () => ({
      renderer: "HUD",
      active: true,
      parent_layout_node_id: parentId,
      reference_id: referenceId,
      position_writers: ["SHARED"],
      size_writers: ["FIXED"],
      layout_bounds: structuredClone(bounds),
      local_size: { width: bounds.width, height: bounds.height },
      image: null,
      ...extras,
    }),
  };
}

/** 构造真实 IMG DOM 适配器测试输入，按节点或祖先配置浏览器计算矩阵。 */
function imageDomBinding({
  elementTransform = "none",
  parentTransform = "none",
  elementZoom = "1",
  parentZoom = "1",
  width = 100,
  height = 50,
  naturalWidth = 100,
  naturalHeight = 50,
  padding = 0,
  border = 0,
  computedSize = {},
} = {}) {
  const styleByElement = new Map();
  const parent = { isConnected: true, parentElement: null };
  const element = {
    tagName: "IMG",
    isConnected: true,
    parentElement: parent,
    naturalWidth,
    naturalHeight,
    clientWidth: width,
    clientHeight: height,
    offsetWidth: width + border * 2,
    offsetHeight: height + border * 2,
    getBoundingClientRect: () => ({ x: 0, y: 0, width: 100, height: 100 }),
  };
  styleByElement.set(element, { display: "block", visibility: "visible", objectFit: "contain", transform: elementTransform, zoom: elementZoom,
    paddingLeft: `${padding}px`, paddingRight: `${padding}px`, paddingTop: `${padding}px`, paddingBottom: `${padding}px`,
    borderLeftWidth: `${border}px`, borderRightWidth: `${border}px`, borderTopWidth: `${border}px`, borderBottomWidth: `${border}px`, ...computedSize });
  styleByElement.set(parent, { display: "block", visibility: "visible", transform: parentTransform, zoom: parentZoom });
  return createDomLayoutBinding(element, {
    layout_node_id: "image",
    cssToLayout: (rect) => rect,
    readParentLayoutNodeId: () => "panel",
    readReferenceId: () => "panel",
    readPositionWriters: () => ["SHARED"],
    readSizeWriters: () => ["FIXED"],
    getComputedStyle: (target) => styleByElement.get(target),
  });
}

test("采集器将组件引用解析到同批实际节点或逻辑根，并标注同一 revision", () => {
  const panelBounds = { x: 20, y: 20, width: 100, height: 60 };
  const childBounds = { x: 30, y: 30, width: 20, height: 10 };
  const result = collectLayoutRuntimeSnapshots([
    binding("panel", "viewport", "viewport", panelBounds),
    binding("child", "panel", "panel", childBounds),
    binding("safe-child", "safe-area", "safe-area", { x: 20, y: 20, width: 10, height: 10 }),
  ], () => batch());
  assert.deepEqual(result.runtime_batch, batch());
  assert.deepEqual(result.component_snapshots.map((entry) => entry.component_snapshot.batch_id), ["batch-1", "batch-1", "batch-1"]);
  assert.deepEqual(result.component_snapshots.map((entry) => entry.component_snapshot.viewport_revision), [4, 4, 4]);
  assert.deepEqual(result.component_snapshots[0].component_snapshot.reference_bounds, VIEWPORT);
  assert.deepEqual(result.component_snapshots[1].component_snapshot.reference_bounds, panelBounds);
  assert.deepEqual(result.component_snapshots[2].component_snapshot.reference_bounds, SAFE_AREA);
});

test("同一批采集中 viewport_revision 或 batch_id 变化会整体拒绝", () => {
  let reads = 0;
  const changingRevision = () => batch(reads++ === 0 ? 4 : 5);
  assert.throws(() => collectLayoutRuntimeSnapshots([binding("item", "viewport", "viewport", { x: 0, y: 0, width: 10, height: 10 })], changingRevision), /viewport_revision 发生变化/);
  reads = 0;
  const changingId = () => batch(4, reads++ === 0 ? "batch-1" : "batch-2");
  assert.throws(() => collectLayoutRuntimeSnapshots([binding("item", "viewport", "viewport", { x: 0, y: 0, width: 10, height: 10 })], changingId), /runtime_batch 或 viewport_revision 发生变化/);
});

test("采集接口不接受冻结节点、计划或异步回调伪造正式运行证据", () => {
  const item = binding("item", "viewport", "viewport", { x: 0, y: 0, width: 10, height: 10 });
  assert.throws(() => collectLayoutRuntimeSnapshots([{ ...item, layout_execution: {} }], () => batch()), /只能包含 layout_node_id 和 readSnapshot/);
  assert.throws(() => collectLayoutRuntimeSnapshots([item], async () => batch()), /必须同步返回运行上下文/);
  assert.throws(() => collectLayoutRuntimeSnapshots([{ layout_node_id: "item", readSnapshot: async () => ({}) }], () => batch()), /必须同步返回实际/);
  assert.throws(() => collectLayoutRuntimeSnapshots([item], () => ({ ...batch(), layout_nodes: [] })), /不能携带冻结 layout nodes/);
});

test("DOM adapter 读取实际 AABB、未变换局部尺寸、图像内容和动态父参照", () => {
  const styleByElement = new Map();
  const parent = { isConnected: true, parentElement: null };
  const element = {
    tagName: "IMG",
    isConnected: true,
    parentElement: parent,
    naturalWidth: 120,
    naturalHeight: 60,
    src: 'https://example.test/panel.png',
    currentSrc: 'https://example.test/panel@2x.png',
    clientWidth: 20,
    clientHeight: 10,
    offsetWidth: 20,
    offsetHeight: 10,
    getBoundingClientRect: () => ({ x: 40, y: 20, width: 80, height: 30 }),
  };
  styleByElement.set(element, { display: "block", visibility: "visible", objectFit: "contain" });
  styleByElement.set(parent, { display: "block", visibility: "visible" });
  const domBinding = createDomLayoutBinding(element, {
    layout_node_id: "image",
    cssToLayout: (rect) => ({ x: rect.x / 2, y: rect.y / 2, width: rect.width / 2, height: rect.height / 2 }),
    readParentLayoutNodeId: () => "panel",
    readReferenceId: () => "panel",
    readPositionWriters: () => ["SHARED"],
    readSizeWriters: () => ["FIXED"],
    getComputedStyle: (target) => styleByElement.get(target),
  });
  const snapshot = domBinding.readSnapshot();
  assert.equal(domBinding.layout_node_id, "image");
  assert.equal(snapshot.renderer, "DOM");
  assert.equal(snapshot.active, true);
  assert.deepEqual(snapshot.layout_bounds, { x: 20, y: 10, width: 40, height: 15 });
  assert.deepEqual(snapshot.local_size, { width: 10, height: 5 });
  assert.deepEqual(snapshot.image.source_size, { width: 120, height: 60 });
  assert.deepEqual(snapshot.image.source_logical_size, { width: 60, height: 30 });
  assert.equal(snapshot.image.source_size_kind, "browser-intrinsic");
  assert.equal(snapshot.image.source_id, 'https://example.test/panel@2x.png');
  assert.deepEqual(snapshot.image.display_size, { width: 10, height: 5 });
  assert.deepEqual(snapshot.image.content_box_size, { width: 10, height: 5 });
  assert.deepEqual(snapshot.position_writers, ["SHARED"]);

  const collected = collectLayoutRuntimeSnapshots([
    binding("panel", "viewport", "viewport", { x: 10, y: 10, width: 100, height: 50 }),
    domBinding,
  ], () => batch());
  const collectedImage = collected.component_snapshots.find((entry) => entry.layout_node_id === "image").component_snapshot;
  assert.deepEqual(collectedImage.reference_bounds, { x: 10, y: 10, width: 100, height: 50 });
  assert.deepEqual(collectedImage.layout_bounds, snapshot.layout_bounds);
});

test("DOM 九宫回调保留实际专用倍率与切片边距", () => {
  const element = { isConnected: true, parentElement: null, offsetWidth: 30, offsetHeight: 24,
    getBoundingClientRect: () => ({ x: 0, y: 0, width: 30, height: 24 }) };
  const border = { left: 4, right: 4, top: 4, bottom: 4 };
  const binding = createDomLayoutBinding(element, {
    layout_node_id: "skin", cssToLayout: (rect) => rect,
    readParentLayoutNodeId: () => "viewport", readReferenceId: () => "viewport",
    readPositionWriters: () => ["DOM_LAYOUT"], readSizeWriters: () => ["FIXED"],
    getComputedStyle: () => ({ display: "block", visibility: "visible" }),
    readImage: () => ({ source_size: { width: 16, height: 16 }, source_size_kind: "resource-pixels", display_size: { width: 30, height: 24 },
      slice_scale: 1.00000001, slice_borders: border, display_borders: border }),
  });
  const image = binding.readSnapshot().image;
  assert.equal(image.slice_scale, 1.00000001);
  assert.deepEqual(image.slice_borders, border);
  assert.deepEqual(image.display_borders, border);
});

test("默认 IMG 适配器拒绝元素或祖先的非等比变换", () => {
  const elementScale = imageDomBinding({ elementTransform: "matrix(2, 0, 0, 1, 0, 0)", width: 100, height: 100, naturalWidth: 100, naturalHeight: 100 });
  assert.throws(() => elementScale.readSnapshot(), /累计 CSS transform 非等比或含剪切.*readImage/);

  const ancestorScale = imageDomBinding({ parentTransform: "matrix(1, 0, 0, 2, 0, 0)", width: 100, height: 100, naturalWidth: 100, naturalHeight: 100 });
  assert.throws(() => ancestorScale.readSnapshot(), /累计 CSS transform 非等比或含剪切.*readImage/);
});

test("默认 IMG 适配器拒绝未计入变换矩阵的元素与祖先 CSS zoom", () => {
  assert.throws(() => imageDomBinding({ elementZoom: "2" }).readSnapshot(), /CSS zoom.*readImage/);
  assert.throws(() => imageDomBinding({ parentZoom: "150%" }).readSnapshot(), /CSS zoom.*readImage/);
  assert.doesNotThrow(() => imageDomBinding({ parentZoom: "100%" }).readSnapshot());
});

test("默认 IMG 适配器允许旋转与累计等比缩放并记录变换后的内容尺寸", () => {
  const binding = imageDomBinding({
    elementTransform: "matrix(0, 1, -1, 0, 0, 0)",
    parentTransform: "matrix(2, 0, 0, 2, 0, 0)",
    width: 50,
    height: 50,
    naturalWidth: 100,
    naturalHeight: 50,
  });
  const snapshot = binding.readSnapshot();
  assert.deepEqual(snapshot.image.source_size, { width: 100, height: 50 });
  assert.equal(snapshot.image.effective_scale, 2);
  assert.deepEqual(snapshot.image.display_size, { width: 100, height: 50 });
  assert.deepEqual(snapshot.image.content_box_size, { width: 100, height: 100 });
  assert.deepEqual(snapshot.local_size, { width: 50, height: 50 });
});

test("默认 IMG 在计算显示框前排除 padding 和 border", () => {
  const snapshot = imageDomBinding({ width: 120, height: 70, padding: 10, border: 3 }).readSnapshot();
  assert.deepEqual(snapshot.local_size, { width: 126, height: 76 });
  assert.deepEqual(snapshot.image.content_box_size, { width: 100, height: 50 });
  assert.deepEqual(snapshot.image.display_size, { width: 100, height: 50 });
});

test("默认 IMG 使用 CSS 亚像素尺寸以避免从整数盒扣除小数内边距", () => {
  for (const computedSize of [
    { width: "100px", height: "50px", boxSizing: "content-box" },
    { width: "106.2px", height: "56.2px", boxSizing: "border-box" },
  ]) {
    const snapshot = imageDomBinding({ padding: 0.1, border: 3, computedSize }).readSnapshot();
    assert.deepEqual(snapshot.image.content_box_size, { width: 100, height: 50 });
    assert.deepEqual(snapshot.image.display_size, { width: 100, height: 50 });
  }
});

test("DOM adapter 通过祖先可见性和挂载状态标记卸载节点，保留空父参照与空几何", () => {
  const parent = { isConnected: true, parentElement: null };
  const element = {
    isConnected: true,
    parentElement: parent,
    offsetWidth: 0,
    offsetHeight: 0,
    getBoundingClientRect: () => ({ x: 0, y: 0, width: 0, height: 0 }),
  };
  const binding = createDomLayoutBinding(element, {
    layout_node_id: "unmounted",
    cssToLayout: (rect) => rect,
    readParentLayoutNodeId: () => null,
    readReferenceId: () => null,
    readPositionWriters: () => [],
    readSizeWriters: () => [],
    getComputedStyle: (target) => target === parent
      ? { display: "none", visibility: "visible" }
      : { display: "block", visibility: "visible" },
  });
  const snapshot = binding.readSnapshot();
  assert.equal(snapshot.active, false);
  assert.equal(snapshot.parent_layout_node_id, null);
  assert.equal(snapshot.reference_id, null);
  assert.equal(snapshot.layout_bounds, null);
  assert.equal(snapshot.local_size, null);
  assert.deepEqual(snapshot.position_writers, []);
});

test("采集器拒绝回调提供与同批实测参照不一致的矩形", () => {
  const wrong = { x: 1, y: 1, width: 9, height: 9 };
  assert.throws(() => collectLayoutRuntimeSnapshots([
    binding("item", "viewport", "viewport", { x: 2, y: 2, width: 10, height: 10 }, { reference_bounds: wrong }),
  ], () => batch()), /reference_bounds 与同批实际参照 viewport 不一致/);
});
