import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { normalizeVisualRegionDefinition } from "./effect_image_annotation_core.mjs";
import { decodePngRgba, encodePngRgba } from "./effect_image_raster.mjs";
import { AUTOMATIC_LAYOUT_DECISION_METHOD, AUTOMATIC_LAYOUT_DECISION_SCHEMA } from "./automatic-layout-decision.mjs";
import { main } from "./generate_layout_annotation.mjs";

/** 计算测试文件的标准 SHA。 */
function sha256(bytes) { return `sha256:${createHash("sha256").update(bytes).digest("hex")}`; }
/** 构造最小但完整的 Stage A 确认文件链，布局生成器必须逐文件复算它。 */
async function fixture() {
  // 生成器会为根视口和每个确认元素绘制短编号；fixture 画布留出真实标签的避让空间。
  const root = await mkdtemp(join(tmpdir(), "layout-generator-")); const original = encodePngRgba(180, 100, Buffer.alloc(180 * 100 * 4, 220)); await writeFile(join(root, "reference.png"), original);
  const region = { id: "panel-region", annotation_number: 1, scene_id: "main", state_id: "default", bounds: { x: 2, y: 2, width: 30, height: 24 }, owner_type: "runtime-rendered", implementation_plan: { mode: "runtime-program", summary: "程序布局" } };
  const elements = [{ element_id: "panel-element", element_type: "container", role: "container", bounds: { x: 2, y: 2, width: 30, height: 24 }, scene_id: region.scene_id, state_id: region.state_id, region_id: region.id, component_id: "panel", placement_id: "panel-placement", parent_element_id: "viewport", semantic_grouping: { kind: "region", rationale: "组织该场景中可交互的布局入口" }, ui_layout: { grouping_basis: ["POSITION"], layout_owner: "SELF", size_policy: "FIXED", overflow_policy: "KEEP_VISIBLE", safe_area_policy: "INSIDE_SAFE_AREA", interaction_policy: "NONE" }, empty_container: false }, { element_id: "button-element", element_type: "component", role: "component", bounds: { x: 6, y: 6, width: 10, height: 8 }, scene_id: region.scene_id, state_id: region.state_id, region_id: region.id, component_id: "button", placement_id: "button-placement", parent_element_id: "panel-element", semantic_grouping: { kind: "standalone", rationale: "这是独立绘制的完整运行时按钮元素" }, ui_layout: { grouping_basis: ["INTERACTION"], layout_owner: "SELF", size_policy: "FIXED", overflow_policy: "KEEP_VISIBLE", safe_area_policy: "INSIDE_SAFE_AREA", interaction_policy: "HIT_TARGET" }, empty_container: false }];
  // 与正式拆解器一致，确认工件必须冻结区域归属，不能靠省略字段逃过图片尺寸校验。
  for (const element of elements) element.owner_type = region.owner_type;
  // 该节点故意与 proposal 元素不同，用来证明布局入口不会读取预存 layout_nodes。
  const nodes = [{ layout_node_id: "ignored-manifest-node", region_id: region.id, parent_layout_node_id: "viewport", ui_layout: { grouping_basis: ["POSITION"], layout_owner: "SELF", size_policy: "FIXED", overflow_policy: "KEEP_VISIBLE", safe_area_policy: "INSIDE_SAFE_AREA", interaction_policy: "NONE" }, target_bounds: { x: 1, y: 1, width: 2, height: 2 }, layout_role: "container" }];
  const regionSnapshot = { annotation_number: region.annotation_number, region_id: region.id, scene_id: region.scene_id, state_id: region.state_id };
  const annotationMetadata = { schema: "effect-image-annotation/png/1", layout: "image-plus-right-panel", width: 50, height: 30, panel_content_complete: true, regions: [regionSnapshot] }; const annotationBytes = encodePngRgba(50, 30, Buffer.alloc(50 * 30 * 4, 240), annotationMetadata); const annotationFile = "evidence/v2/decomposition.png"; await mkdir(join(root, "evidence/v2"), { recursive: true }); await writeFile(join(root, annotationFile), annotationBytes);
  const proposalFile = "evidence/v2/proposal.json"; const proposal = { proposal_id: "proposal-1", scene_id: region.scene_id, state_id: region.state_id, annotation_file: annotationFile, decomposition_elements: elements, regions: [regionSnapshot], technical_analysis: { schema_version: "1", decomposition_elements: elements, regions: [{ annotation_number: region.annotation_number, region_id: region.id, scene_id: region.scene_id, state_id: region.state_id, decomposition_elements: elements }] } }; const proposalBytes = Buffer.from(JSON.stringify(proposal)); await writeFile(join(root, proposalFile), proposalBytes);
  const userText = "确认拆解后进入布局"; const acceptedAt = "2026-08-15T00:20:00Z"; const decisionFile = "evidence/v2/decision.json"; const decision = { author_role: "user", resolution_status: "resolved", resolved_from: "USER_INPUT_REQUIRED", status: "accepted", confirmation_mode: "manual", confirmation_id: "decomp-1", proposal_id: proposal.proposal_id, user_statement: userText, accepted_at: acceptedAt, scene_id: region.scene_id, state_id: region.state_id, regions: [regionSnapshot] }; const decisionBytes = Buffer.from(JSON.stringify(decision)); await writeFile(join(root, decisionFile), decisionBytes);
  const receiptFile = ".workflow-control/user-resolutions/decomp-receipt.json"; const receipt = { message_id: "message-1", thread_id: "thread-1", author_role: "user", resolution_status: "resolved", resolved_from: "USER_INPUT_REQUIRED", resolution_id: "resolution-1", user_statement: userText, accepted_at: acceptedAt, scene_id: region.scene_id, state_id: region.state_id }; const receiptBytes = Buffer.from(JSON.stringify(receipt)); await mkdir(dirname(join(root, receiptFile)), { recursive: true }); await writeFile(join(root, receiptFile), receiptBytes);
  const record = { confirmation_schema: "visual-decomposition-confirmation/1.0", confirmation_id: "decomp-1", status: "accepted", confirmation_mode: "manual", proposal_id: proposal.proposal_id, proposal_file: proposalFile, annotation_file: annotationFile, annotation_mime: "image/png", annotation_width: 50, annotation_height: 30, annotation_schema: annotationMetadata.schema, annotation_layout: annotationMetadata.layout, decision_record_file: decisionFile, user_decision_receipt_file: receiptFile, scene_id: region.scene_id, state_id: region.state_id, user_original_text: userText, accepted_at: acceptedAt };
  const layoutDecisionFile = "evidence/v2/automatic-layout-decision.json"; const layoutDecision = { decision_schema: AUTOMATIC_LAYOUT_DECISION_SCHEMA, decision_id: "layout-decision-1", decision_method: AUTOMATIC_LAYOUT_DECISION_METHOD, scene_id: region.scene_id, state_id: region.state_id, decomposition_confirmation_id: record.confirmation_id, elements: [{ element_id: "panel-element", horizontal_alignment: "left", vertical_alignment: "top" }, { element_id: "button-element", horizontal_alignment: "center", vertical_alignment: "center" }] }; const layoutDecisionBytes = Buffer.from(JSON.stringify(layoutDecision)); await writeFile(join(root, layoutDecisionFile), layoutDecisionBytes);
  const manifest = { reference_target: { original_file: "reference.png" }, coverage_audit: { regions: [{ ...region, confirmation: record }] }, scene_reconstruction_contract: { target_conditions: { scene_id: "main", state_id: "default", viewport: { width: 180, height: 100 } }, visual_decomposition_confirmation: record, layout_decomposition: { layout_nodes: nodes } } }; const manifestFile = "manifest.json"; await writeFile(join(root, manifestFile), JSON.stringify(manifest));
  return { root, manifest, manifestFile, record, proposal, proposalFile, decision, decisionFile, receipt, receiptFile, layoutDecision, layoutDecisionFile, nodes, elements, args() { return [manifestFile, "--project-root", root, "--scene-id", "main", "--state-id", "default", "--output", "evidence/v2/layout.png", "--decomposition-confirmation-id", record.confirmation_id, "--layout-decision-file", layoutDecisionFile]; } };
}

/** 重写已确认 proposal 及其后续决定身份，测试遗漏/新增节点会被元素集合门拒绝。 */
async function rewriteProposal(value, elements, rebind = true) { value.proposal.decomposition_elements = elements; value.proposal.technical_analysis.decomposition_elements = elements; value.proposal.technical_analysis.regions[0].decomposition_elements = elements; const proposalBytes = Buffer.from(JSON.stringify(value.proposal)); await writeFile(join(value.root, value.proposalFile), proposalBytes); if (!rebind) return; const decisionBytes = Buffer.from(JSON.stringify(value.decision)); await writeFile(join(value.root, value.decisionFile), decisionBytes); const receiptBytes = Buffer.from(JSON.stringify(value.receipt)); await writeFile(join(value.root, value.receiptFile), receiptBytes); const layoutDecisionBytes = Buffer.from(JSON.stringify(value.layoutDecision)); await writeFile(join(value.root, value.layoutDecisionFile), layoutDecisionBytes); value.manifest.scene_reconstruction_contract.visual_decomposition_confirmation = value.record; value.manifest.coverage_audit.regions[0].confirmation = value.record; await writeFile(join(value.root, value.manifestFile), JSON.stringify(value.manifest)); }

test("拆解未人工 accepted 时阻断布局生成，确认摘要缺失或陈旧不阻断", async () => {
  const pending = await fixture(); pending.record.status = "pending"; await writeFile(join(pending.root, pending.manifestFile), JSON.stringify(pending.manifest)); assert.equal(await main(pending.args()), 1);
  const staleDigest = await fixture(); await writeFile(join(staleDigest.root, staleDigest.manifestFile), JSON.stringify(staleDigest.manifest)); assert.equal(await main(staleDigest.args()), 0);
});
test("完整 Stage A 文件链生成四件产物且重复输入可复现", async () => {
  const value = await fixture();
  const originalReference = await readFile(join(value.root, "reference.png"));
  /** 执行一次生成并捕获 stdout 中对 generation-result 自身的外部 SHA。 */
  async function runGeneration() {
    const logs = []; const originalLog = console.log; console.log = (...args) => logs.push(args.join(" "));
    try { assert.equal(await main(value.args()), 0); } finally { console.log = originalLog; }
    return JSON.parse(logs.at(-1));
  }
  const firstStdout = await runGeneration();
  const generationPath = join(value.root, firstStdout.generation_result_file);
  const generationBytes = await readFile(generationPath); const result = JSON.parse(generationBytes.toString("utf8"));
  const artifacts = ["layout_annotation_file", "layout_nodes_file", "layout_decision_file"];
  const artifactBytes = new Map();
  for (const fileField of artifacts) { const bytes = await readFile(join(value.root, result[fileField])); artifactBytes.set(fileField, bytes); assert(bytes.length > 0, `${fileField} 应实际生成`); }
  const decoded = decodePngRgba(artifactBytes.get("layout_annotation_file"));
  assert.equal(decoded.metadata.decomposition_confirmation_id, value.record.confirmation_id); assert.equal(decoded.metadata.scene_id, "main"); assert.deepEqual(decoded.metadata.nodes.filter((node) => !node.is_root_container).map((node) => node.element_id), value.elements.map((element) => element.element_id)); assert.deepEqual(decoded.metadata.nodes.find((node) => node.element_id === "button-element").axis_alignment, { horizontal: "center", vertical: "center" }); assert.deepEqual(decoded.metadata.nodes.map((node) => ({ marker_id: node.marker_id, parent_marker_id: node.parent_marker_id, is_root_container: node.is_root_container })), [{ marker_id: "L01", parent_marker_id: "R01", is_root_container: false }, { marker_id: "L02", parent_marker_id: "L01", is_root_container: false }, { marker_id: "R01", parent_marker_id: null, is_root_container: true }]); assert(decoded.metadata.visible_rows.filter((row) => row.marker_id === "L01").map((row) => row.text).join("").includes("停靠=")); assert(decoded.metadata.visible_rows.filter((row) => row.marker_id === "L02").map((row) => row.text).join("").includes("停靠=")); assert(decoded.metadata.visible_rows.some((row) => row.marker_id === "R01" && row.text.includes("无上级"))); assert(!decoded.metadata.nodes.some((node) => node.layout_node_id === "ignored-manifest-node"));
  assert.deepEqual(JSON.parse(artifactBytes.get("layout_decision_file").toString("utf8")), value.layoutDecision, "layout-decision.json 必须保留输入决策内容"); assert.deepEqual(await readFile(join(value.root, "reference.png")), originalReference, "布局阶段不得改写视觉参考图");
  const firstFiles = new Map(); for (const fileField of artifacts) firstFiles.set(fileField, Buffer.from(artifactBytes.get(fileField))); firstFiles.set("generation_result_file", Buffer.from(generationBytes));
  const secondStdout = await runGeneration(); const secondResultBytes = await readFile(join(value.root, secondStdout.generation_result_file)); assert.deepEqual(secondResultBytes, firstFiles.get("generation_result_file"), "相同输入应生成相同 generation-result"); for (const fileField of artifacts) assert.deepEqual(await readFile(join(value.root, result[fileField])), firstFiles.get(fileField), `${fileField} 应保持确定性`);
});
test("已确认 proposal 遗漏或新增元素时未重新确认则拒绝生成", async () => { for (const omit of [true, false]) { const value = await fixture(); const elements = omit ? [value.elements[0]] : [...value.elements, { ...value.elements[1], element_id: "extra-element" }]; await rewriteProposal(value, elements, false); assert.equal(await main(value.args()), 1); } });
test("已确认 proposal 的实际语义内容更新后，布局按最新内容生成且摘要漂移不阻断", async () => { const value = await fixture(); const changed = value.elements.map((element) => element.element_id === "button-element" ? { ...element, semantic_grouping: { ...element.semantic_grouping, rationale: "改变后的功能归属理由" } } : element); await rewriteProposal(value, changed, false); assert.equal(await main(value.args()), 0); const bytes = await readFile(join(value.root, "evidence/v2/layout.png")); const button = decodePngRgba(bytes).metadata.nodes.find((node) => node.element_id === "button-element"); assert.equal(button.semantic_grouping.rationale, "改变后的功能归属理由"); });
test("重新确认后的元素 bounds 变化会生成不同布局结果", async () => { const value = await fixture(); assert.equal(await main(value.args()), 0); const original = await readFile(join(value.root, "evidence/v2/layout.png")); const changed = value.elements.map((element) => element.element_id === "button-element" ? { ...element, bounds: { ...element.bounds, width: element.bounds.width + 3 } } : element); await rewriteProposal(value, changed, true); assert.equal(await main(value.args()), 0); const updated = await readFile(join(value.root, "evidence/v2/layout.png")); assert.notDeepEqual(updated, original); });
test("缺失或非法显式智能布局决策时必须关闭生成", async () => { const missing = await fixture(); assert.equal(await main(missing.args().slice(0, -2)), 1); const invalid = await fixture(); invalid.layoutDecision.elements[0].horizontal_alignment = "diagonal"; const bytes = Buffer.from(JSON.stringify(invalid.layoutDecision)); await writeFile(join(invalid.root, invalid.layoutDecisionFile), bytes); assert.equal(await main(invalid.args()), 1); });
test("智能布局决策遗漏、新增或调序元素时必须关闭生成", async () => { for (const mutate of [items => items.slice(1), items => [...items, { element_id: "fake-element", horizontal_alignment: "left", vertical_alignment: "top" }], items => [items[1], items[0]]]) { const value = await fixture(); value.layoutDecision.elements = mutate(value.layoutDecision.elements); const bytes = Buffer.from(JSON.stringify(value.layoutDecision)); await writeFile(join(value.root, value.layoutDecisionFile), bytes); assert.equal(await main(value.args()), 1); } });

test("默认静态布局只写 PNG 和事实，不创建审阅 HTML", async () => {
  const value = await fixture();
  assert.equal(await main(value.args()), 0);
  const result = JSON.parse(await readFile(join(value.root, "evidence/v2/generation-result.json"), "utf8"));
  assert.equal(Object.hasOwn(result, "layout_review_file"), false);
  assert.equal(Object.hasOwn(result, "layout_review_sha256"), false);
  await assert.rejects(readFile(join(value.root, "evidence/v2/review.html")), { code: "ENOENT" });
  for (const field of ["layout_annotation_file", "layout_nodes_file", "layout_decision_file"]) assert.ok((await readFile(join(value.root, result[field]))).length > 0);
});

test("旧交互审阅参数提示使用工坊且不生成 HTML", async () => {
  const value = await fixture();
  const messages = [];
  const originalError = console.error;
  console.error = (message) => messages.push(String(message));
  try {
    assert.equal(await main([...value.args(), "--interactive-review"]), 1);
  } finally {
    console.error = originalError;
  }
  assert.match(messages.join("\n"), /阶段 5 审阅卡片/);
  await assert.rejects(readFile(join(value.root, "evidence/v2/review.html")), { code: "ENOENT" });
  await assert.rejects(readFile(join(value.root, "evidence/v2/generation-result.json")), { code: "ENOENT" });
});
