import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { decodePngRgba, encodePngRgba } from "../../phaser4-game-asset-integration/scripts/effect_image_raster.mjs";
import { deriveAutomaticLayoutFacts, deriveFinalLayoutNodesFromDecompositionElements, renderLayoutAnnotation } from "../../phaser4-game-asset-integration/scripts/layout_annotation_contract.mjs";
import { buildLayoutNodesDocument, buildLayoutReviewBindings, deriveLayoutReviewArtifactPaths, renderLayoutReviewBundle, serializeJson } from "../../phaser4-game-asset-integration/scripts/layout_review_bundle.mjs";
import { validateAutomaticLayoutDecision } from "../../phaser4-game-asset-integration/scripts/automatic-layout-decision.mjs";
import { readLayoutReviewPayload } from "../../phaser4-game-asset-integration/scripts/layout_review_page.mjs";
import { validateConfirmationGroups } from "../../phaser4-game-asset-integration/scripts/visual-manifest-confirmation.mjs";
import { validateLayoutAnnotationConfirmation } from "./layout_annotation_confirmation.mjs";

const SHA = `sha256:${"a".repeat(64)}`;

/** 构造结构完整的布局确认；确认 SHA 由不含自身的稳定投影计算。 */
function confirmation(overrides = {}) {
  const base = {
    confirmation_schema: "layout-annotation-confirmation/1.0", confirmation_id: "layout-confirmation-1", status: "accepted", confirmation_mode: "manual",
    layout_annotation_file: "evidence/v2/layout.png", layout_annotation_width: 64, layout_annotation_height: 48,
    layout_annotation_schema: "layout-annotation/png/1", layout_annotation_layout: "image-plus-right-panel", layout_review_file: "evidence/v2/review.html", layout_nodes_file: "evidence/v2/layout-nodes.json", decomposition_confirmation_id: "decomp-1", layout_decision_file: "evidence/v2/layout-decision.json", layout_decision_id: "layout-decision-1", scene_id: "main", state_id: "default",
    user_original_text: "确认布局图", decision_record_file: "evidence/v2/layout-decision-record.json", user_decision_receipt_file: "evidence/v2/layout-receipt.json", accepted_at: "2026-01-01T00:00:00Z",
  };
  const result = { ...base, ...overrides };
  return { ...result };
}

/** 构造文件级布局确认链，覆盖 PNG、审阅页、节点 JSON、decision 和 receipt。 */
async function fileBackedConfirmation({ firstBatch = false, viewportParentsOnly = false } = {}) {
  const projectRoot = await mkdtemp(join(tmpdir(), "layout-confirmation-"));
  const original = encodePngRgba(64, 48, Buffer.alloc(64 * 48 * 4, 220)); const referenceFile = "reference.png"; await writeFile(join(projectRoot, referenceFile), original);
  const nodes = [{ layout_node_id: "panel", element_id: "panel", element_type: "container", parent_element_id: "viewport", parent_layout_node_id: "viewport", semantic_grouping: { kind: "region", rationale: "组织对话框中的独立入口" }, ui_layout: { grouping_basis: ["POSITION"], layout_owner: "SELF", size_policy: "FIXED", overflow_policy: "KEEP_VISIBLE", safe_area_policy: "INSIDE_SAFE_AREA", interaction_policy: "NONE" }, region_id: "panel-region", component_id: "panel", placement_id: "panel-placement", target_bounds: { x: 2, y: 2, width: 16, height: 12 }, layout_role: "container", axis_alignment: { horizontal: "center", vertical: "center" } }, { layout_node_id: "button", element_id: "button", element_type: "component", parent_element_id: "panel", parent_layout_node_id: "panel", semantic_grouping: { kind: "standalone", rationale: "完整按钮在区域内独立布局" }, ui_layout: { grouping_basis: ["INTERACTION"], layout_owner: "PARENT", size_policy: "FIXED", overflow_policy: "KEEP_VISIBLE", safe_area_policy: "INSIDE_SAFE_AREA", interaction_policy: "HIT_TARGET" }, region_id: "panel-region", component_id: "button", placement_id: "button-placement", target_bounds: { x: 5, y: 5, width: 6, height: 4 }, node_type: "element", axis_alignment: { horizontal: "center", vertical: "center" } }];
  const safeAreaBounds = firstBatch ? { x: 2, y: 2, width: 56, height: 44 } : null;
  if (firstBatch) {
    // 一条真实文件链同时覆盖安全区根、兄弟参照和有理由的非根溢出。
    nodes[0].parent_element_id = "safe-area"; nodes[0].parent_layout_node_id = "safe-area";
    nodes[1].ui_layout.position_reference_id = "icon";
    nodes.push(
      { layout_node_id: "icon", element_id: "icon", element_type: "component", node_type: "element", parent_element_id: "panel", parent_layout_node_id: "panel", semantic_grouping: { kind: "standalone", rationale: "同级图标提供位置参照" }, ui_layout: { grouping_basis: ["POSITION"], layout_owner: "PARENT", size_policy: "FIXED", overflow_policy: "KEEP_VISIBLE", safe_area_policy: "INSIDE_SAFE_AREA", interaction_policy: "NONE" }, region_id: "panel-region", component_id: "icon", placement_id: "icon-placement", target_bounds: { x: 3, y: 3, width: 2, height: 2 }, axis_alignment: { horizontal: "left", vertical: "top" } },
      { layout_node_id: "badge", element_id: "badge", element_type: "component", node_type: "element", parent_element_id: "panel", parent_layout_node_id: "panel", semantic_grouping: { kind: "standalone", rationale: "角标作为独立装饰节点" }, ui_layout: { grouping_basis: ["POSITION"], layout_owner: "PARENT", size_policy: "FIXED", overflow_policy: "KEEP_VISIBLE", safe_area_policy: "INSIDE_SAFE_AREA", interaction_policy: "NONE", visual_overflow: { reason: "角标绘制在卡片右沿之外" } }, region_id: "panel-region", component_id: "badge", placement_id: "badge-placement", target_bounds: { x: 17, y: 5, width: 2, height: 2 }, axis_alignment: { horizontal: "left", vertical: "top" } },
    );
  }
  if (viewportParentsOnly) {
    // 此变体验证安全区只来自冻结 target；所有业务节点仍明确以 viewport 为父级和位置参照。
    const panel = nodes.find((node) => node.layout_node_id === "panel");
    panel.empty_container = true;
    panel.ui_layout.grouping_basis = ["LAYOUT"];
    for (const node of nodes) {
      node.parent_element_id = "viewport";
      node.parent_layout_node_id = "viewport";
      node.ui_layout.position_reference_id = "viewport";
      delete node.ui_layout.visual_overflow;
    }
  }
  const elements = nodes.map((node) => ({ element_id: node.element_id, element_type: node.element_type, role: node.layout_role ?? node.node_type, bounds: { ...node.target_bounds }, scene_id: "main", state_id: "default", region_id: "panel-region", component_id: node.component_id, placement_id: node.placement_id, parent_element_id: node.parent_element_id, semantic_grouping: node.semantic_grouping, ui_layout: node.ui_layout, empty_container: node.element_type === "container" ? node.empty_container === true : false }));
  const upstreamSha = `sha256:${"b".repeat(64)}`; const proposalFile = "evidence/v2/proposal.json"; const proposal = { proposal_id: "proposal-1", scene_id: "main", state_id: "default", annotation_file: "evidence/v2/decomposition.png", created_at: "2025-12-31T23:00:00Z", decomposition_elements: elements, technical_analysis: { decomposition_elements: elements, regions: [{ region_id: "panel-region", scene_id: "main", state_id: "default", bounds: { x: 0, y: 0, width: 64, height: 48 }, decomposition_elements: elements }] }, regions: [{ region_id: "panel-region", scene_id: "main", state_id: "default" }] };
  if (safeAreaBounds && !viewportParentsOnly) { proposal.safe_area_bounds = safeAreaBounds; proposal.technical_analysis.safe_area_bounds = safeAreaBounds; }
  const proposalBytes = Buffer.from(JSON.stringify(proposal), "utf8"); await mkdir(dirname(join(projectRoot, proposalFile)), { recursive: true }); await writeFile(join(projectRoot, proposalFile), proposalBytes);
  const rootBounds = safeAreaBounds ? { "safe-area": safeAreaBounds } : undefined;
  const layoutDecisionFile = "evidence/v2/automatic-layout-decision.json"; const layoutDecision = { decision_schema: "automatic-layout-decision/1.0", decision_id: "layout-decision-1", decision_method: "visual-judgement", scene_id: "main", state_id: "default", decomposition_confirmation_id: "decomp-1", elements: nodes.map((node) => {
    const axis = firstBatch && node.element_id === "panel" ? { horizontal: "left", vertical: "top" } : node.axis_alignment;
    const center_alignment = firstBatch && node.element_id === "button" ? { horizontal: { mode: "reference", offset: 8, reason: "按钮视觉中心略偏向右侧" } } : undefined;
    return { element_id: node.element_id, horizontal_alignment: axis.horizontal, vertical_alignment: axis.vertical, ...(center_alignment ? { center_alignment } : {}) };
  }) }; const layoutDecisionBytes = serializeJson(layoutDecision); await writeFile(join(projectRoot, layoutDecisionFile), layoutDecisionBytes);
  const decisionErrors = []; const alignmentDecisions = validateAutomaticLayoutDecision(layoutDecision, { elements, sceneId: "main", stateId: "default", decompositionConfirmationId: "decomp-1" }, decisionErrors); assert.deepEqual(decisionErrors, []);
  const layoutNodes = deriveFinalLayoutNodesFromDecompositionElements(elements, { width: 64, height: 48 }, { sceneId: "main", stateId: "default", alignmentDecisions, ...(rootBounds ? { rootBounds } : {}) });
  const facts = deriveAutomaticLayoutFacts(layoutNodes, { width: 64, height: 48 }, { sceneId: "main", stateId: "default", ...(rootBounds ? { rootBounds } : {}) });
  const rendered = renderLayoutAnnotation(original, { width: 64, height: 48 }, facts, { sceneId: "main", stateId: "default", decompositionConfirmationId: "decomp-1", layoutDecisionId: layoutDecision.decision_id });
  const imageFile = "evidence/v2/layout.png"; await writeFile(join(projectRoot, imageFile), rendered.bytes);
  const paths = deriveLayoutReviewArtifactPaths(projectRoot, join(projectRoot, imageFile)); const context = { projectRoot, viewport: { width: 64, height: 48 }, sceneId: "main", stateId: "default", ...(rootBounds ? { root_bounds: rootBounds } : {}), decompositionConfirmationId: "decomp-1", proposalFile, referenceFile, layoutDecisionId: layoutDecision.decision_id };
  const nodesDocument = buildLayoutNodesDocument(facts, context); const nodesBytes = serializeJson(nodesDocument); const bindings = buildLayoutReviewBindings(paths, { ...context }); const reviewBytes = renderLayoutReviewBundle({ nodesDocument, bindings, originalBytes: original, annotationBytes: rendered.bytes, nodesBytes, decisionBytes: layoutDecisionBytes });
  const reviewFile = paths.reviewFile; await writeFile(join(projectRoot, paths.nodesFile), nodesBytes); await writeFile(join(projectRoot, paths.decisionFile), layoutDecisionBytes); await writeFile(join(projectRoot, reviewFile), reviewBytes);
  const decisionFile = "evidence/v2/layout-decision-record.json"; const userText = "确认布局图"; const binding = { layout_annotation_file: imageFile, layout_review_file: reviewFile, layout_nodes_file: paths.nodesFile, decomposition_confirmation_id: "decomp-1", layout_decision_file: paths.decisionFile, layout_decision_id: layoutDecision.decision_id, scene_id: "main", state_id: "default", user_statement: userText, accepted_at: "2026-01-01T00:00:00Z" };
  const decision = { author_role: "user", resolution_status: "resolved", resolved_from: "USER_INPUT_REQUIRED", status: "accepted", confirmation_mode: "manual", confirmation_id: "layout-confirmation-1", ...binding }; const decisionRecordBytes = serializeJson(decision); await writeFile(join(projectRoot, decisionFile), decisionRecordBytes);
  const receiptFile = "evidence/v2/layout-receipt.json"; const receipt = { message_id: "message-layout-1", thread_id: "thread-layout-1", author_role: "user", resolution_status: "resolved", resolved_from: "USER_INPUT_REQUIRED", resolution_id: "resolution-layout-1", ...binding }; const receiptBytes = serializeJson(receipt); await writeFile(join(projectRoot, receiptFile), receiptBytes);
  const record = confirmation({ layout_annotation_file: imageFile, layout_annotation_width: rendered.width, layout_annotation_height: rendered.height, layout_review_file: reviewFile, layout_nodes_file: paths.nodesFile, layout_decision_file: paths.decisionFile, layout_decision_id: layoutDecision.decision_id, decision_record_file: decisionFile, user_decision_receipt_file: receiptFile });
  return { projectRoot, record, decisionFile, receiptFile, layoutDecisionFile, context: { ...context, layoutNodes, checkFiles: true } };
}

const context = { sceneId: "main", stateId: "default", decompositionConfirmationId: "decomp-1", checkFiles: false };

test("布局确认完整绑定最终布局图、审阅页和上游拆解", () => {
  const errors = [];
  validateLayoutAnnotationConfirmation(confirmation(), context, errors);
  assert.deepEqual(errors, []);
});

test("布局确认拒绝空 ID、文件、schema、时间和非正尺寸", () => {
  const errors = [];
  validateLayoutAnnotationConfirmation(confirmation({ confirmation_id: "", layout_annotation_file: "", layout_review_file: "", layout_nodes_file: "", layout_annotation_schema: "", accepted_at: "not-a-date", layout_annotation_width: 0, layout_annotation_height: -1 }), context, errors);
  assert(errors.some((item) => item.includes("confirmation_id 必须是非空字符串")));
  assert(errors.some((item) => item.includes("layout_annotation_file 必须是非空字符串")));
  assert(errors.some((item) => item.includes("schema")));
  assert(errors.some((item) => item.includes("accepted_at 必须是合法时间")));
  assert(errors.some((item) => item.includes("必须是正整数")));
});

test("布局确认摘要缺失或错误不阻断，但上游业务身份漂移仍失败", () => {
  const changed = confirmation({});
  const errors = []; validateLayoutAnnotationConfirmation(changed, context, errors); assert.deepEqual(errors, []);
  const drift = []; validateLayoutAnnotationConfirmation(confirmation(), { ...context, decompositionConfirmationId: "decomp-drift" }, drift); assert(drift.some((item) => item.includes("上游身份")));
});

test("布局确认文件门拒绝伪造 decision，同时不以审阅页摘要变化阻断", async () => {
  const value = await fileBackedConfirmation();
  const decision = JSON.parse(await readFile(join(value.projectRoot, value.decisionFile), "utf8")); decision.author_role = "system"; await writeFile(join(value.projectRoot, value.decisionFile), JSON.stringify(decision)); const decisionErrors = []; validateLayoutAnnotationConfirmation(value.record, value.context, decisionErrors); assert(decisionErrors.some((item) => item.includes("decision_record") && item.includes("必须是 user 解除")));
  const fresh = await fileBackedConfirmation();
  const review = await readFile(join(fresh.projectRoot, fresh.record.layout_review_file)); await writeFile(join(fresh.projectRoot, fresh.record.layout_review_file), Buffer.concat([review, Buffer.from("\n<!-- harmless formatting change -->\n")]));
  const reviewErrors = []; validateLayoutAnnotationConfirmation(fresh.record, fresh.context, reviewErrors); assert.deepEqual(reviewErrors, []);
});

test("布局确认文件门拒绝伪造 user receipt 和空 JSON", async () => {
  const value = await fileBackedConfirmation(); const receipt = JSON.parse(await readFile(join(value.projectRoot, value.receiptFile), "utf8")); receipt.resolved_from = "SYSTEM"; await writeFile(join(value.projectRoot, value.receiptFile), JSON.stringify(receipt)); const receiptErrors = []; validateLayoutAnnotationConfirmation(value.record, value.context, receiptErrors); assert(receiptErrors.some((item) => item.includes("user_decision_receipt") && (item.includes("USER_INPUT_REQUIRED") || item.includes("SHA-256"))));
  for (const [fileKey, label] of [["decisionFile", "decision_record"], ["receiptFile", "user_decision_receipt"]]) { const fresh = await fileBackedConfirmation(); await writeFile(join(fresh.projectRoot, fresh[fileKey]), "{}"); const errors = []; validateLayoutAnnotationConfirmation(fresh.record, fresh.context, errors); assert(errors.some((item) => item.includes(label) && (item.includes("必须是 JSON 对象") || item.includes("必须是非空值") || item.includes("SHA-256")))); }
});

test("布局确认文件门通过真实 PNG、审阅页、节点 JSON、decision 和 receipt", async () => {
  const value = await fileBackedConfirmation(); const errors = []; validateLayoutAnnotationConfirmation(value.record, value.context, errors); assert.deepEqual(errors, []);
});

test("真实确认链绑定兄弟参照、有理由溢出和显式小安全区，拒绝伪造全屏根", async () => {
  const value = await fileBackedConfirmation({ firstBatch: true });
  const errors = []; validateLayoutAnnotationConfirmation(value.record, value.context, errors); assert.deepEqual(errors, []);
  const nodesPath = join(value.projectRoot, value.record.layout_nodes_file);
  const nodesDocument = JSON.parse(await readFile(nodesPath, "utf8"));
  const button = nodesDocument.layout_nodes.find((node) => node.layout_node_id === "button");
  const badge = nodesDocument.layout_nodes.find((node) => node.layout_node_id === "badge");
  assert.equal(button.parent_layout_node_id, "panel"); assert.equal(button.position_reference_id, "icon"); assert.equal(button.offset.x, 8);
  assert.deepEqual(badge.visual_overflow, { reason: "角标绘制在卡片右沿之外" });
  assert.deepEqual(nodesDocument.root_nodes.find((root) => root.layout_node_id === "safe-area").target_bounds, { x: 2, y: 2, width: 56, height: 44 });

  nodesDocument.root_nodes.find((root) => root.layout_node_id === "safe-area").target_bounds = { x: 0, y: 0, width: 64, height: 48 };
  await writeFile(nodesPath, serializeJson(nodesDocument));
  const driftErrors = []; validateLayoutAnnotationConfirmation(value.record, value.context, driftErrors);
  assert(driftErrors.some((message) => message.includes("safe-area bounds 不一致") || message.includes("root_bounds 无效")), driftErrors.join("；"));
});

test("manifest 确认组把 target 小安全区与伪造全屏 artifact 根冲突拒绝", async () => {
  const value = await fileBackedConfirmation({ firstBatch: true, viewportParentsOnly: true });
  const nodesDocument = JSON.parse(await readFile(join(value.projectRoot, value.record.layout_nodes_file), "utf8"));
  assert(nodesDocument.layout_nodes.every((node) => node.parent_layout_node_id === "viewport" && node.position_reference_id === "viewport"));
  const regionConfirmation = {
    confirmation_schema: "visual-decomposition-confirmation/1.0",
    confirmation_id: "decomp-1",
    confirmation_mode: "manual",
    status: "accepted",
    proposal_id: "proposal-1",
    proposal_file: value.context.proposalFile,
    scene_id: "main",
    state_id: "default",
  };
  const data = {
    reference_target: { original_file: "reference.png" },
    coverage_audit: { regions: [{ annotation_number: 1, id: "panel-region", scene_id: "main", state_id: "default", confirmation: regionConfirmation }] },
    scene_reconstruction_contract: {
      target_conditions: { scene_id: "main", state_id: "default", viewport: { width: 64, height: 48 }, safe_area_bounds: { x: 2, y: 2, width: 56, height: 44 } },
      visual_decomposition_confirmation: regionConfirmation,
      layout_decomposition: { layout_annotation_confirmation: value.record, layout_nodes: nodesDocument.layout_nodes, root_nodes: nodesDocument.root_nodes },
    },
  };

  const safeAreaRoot = nodesDocument.root_nodes.find((root) => root.layout_node_id === "safe-area");
  safeAreaRoot.target_bounds = { x: 0, y: 0, width: 64, height: 48 };
  data.scene_reconstruction_contract.layout_decomposition.root_nodes = nodesDocument.root_nodes;
  const errors = validateConfirmationGroups(data, { projectRoot: value.projectRoot, checkFiles: false });
  assert(errors.some((message) => message.includes("冻结根无效") && message.includes("safe-area")), errors.join("；"));
});

test("真实布局工件同批更新后仍拒绝不继承 proposal 的语义理由", async () => {
  const value = await fileBackedConfirmation();
  const proposalPath = join(value.projectRoot, value.context.proposalFile);
  const proposal = JSON.parse(await readFile(proposalPath, "utf8"));
  const updateReason = (elements) => { const element = elements?.find((item) => item?.element_id === "button"); if (element) element.semantic_grouping.rationale = "布局阶段擅自改变的功能归属理由"; };
  updateReason(proposal.decomposition_elements); updateReason(proposal.technical_analysis?.decomposition_elements); updateReason(proposal.technical_analysis?.regions?.[0]?.decomposition_elements);
  const proposalBytes = serializeJson(proposal); await writeFile(proposalPath, proposalBytes);

  const nodesPath = join(value.projectRoot, value.record.layout_nodes_file);
  const nodesDocument = JSON.parse(await readFile(nodesPath, "utf8"));
  const decisionInput = JSON.parse(await readFile(join(value.projectRoot, value.layoutDecisionFile), "utf8"));
  const decisionBytes = serializeJson(decisionInput); const nodesBytes = serializeJson(nodesDocument); await writeFile(nodesPath, nodesBytes); await writeFile(join(value.projectRoot, value.layoutDecisionFile), decisionBytes); await writeFile(join(value.projectRoot, value.record.layout_decision_file), decisionBytes);

  const originalBytes = await readFile(join(value.projectRoot, "reference.png"));
  const facts = deriveAutomaticLayoutFacts(value.context.layoutNodes, value.context.viewport, { sceneId: value.context.sceneId, stateId: value.context.stateId });
  const rendered = renderLayoutAnnotation(originalBytes, value.context.viewport, facts, { ...value.context });
  await writeFile(join(value.projectRoot, value.record.layout_annotation_file), rendered.bytes);
  const reviewPath = join(value.projectRoot, value.record.layout_review_file); const reviewPayload = readLayoutReviewPayload((await readFile(reviewPath)).toString("utf8"));
  const bindings = structuredClone(reviewPayload.bindings);
  const reviewBytes = renderLayoutReviewBundle({ nodesDocument, bindings, originalBytes, annotationBytes: rendered.bytes, nodesBytes, decisionBytes }); await writeFile(reviewPath, reviewBytes);
  Object.assign(value.record, { layout_annotation_width: rendered.width, layout_annotation_height: rendered.height });


  const decisionPath = join(value.projectRoot, value.decisionFile); const decision = JSON.parse(await readFile(decisionPath, "utf8")); Object.assign(decision, { layout_annotation_width: rendered.width, layout_annotation_height: rendered.height }); const decisionRecordBytes = serializeJson(decision); await writeFile(decisionPath, decisionRecordBytes);
  const receiptPath = join(value.projectRoot, value.receiptFile); const receipt = JSON.parse(await readFile(receiptPath, "utf8")); Object.assign(receipt, { layout_annotation_width: rendered.width, layout_annotation_height: rendered.height }); const receiptBytes = serializeJson(receipt); await writeFile(receiptPath, receiptBytes);
  Object.assign(value.record, {});
  const errors = []; validateLayoutAnnotationConfirmation(value.record, value.context, errors); assert(errors.some((message) => message.includes("未逐项继承 proposal") && message.includes("语义")), errors.join("；"));
});

test("PNG 模式不依赖网页，但仍重算节点并绑定人工决定", async () => {
  const value = await fileBackedConfirmation();
  for (const field of ["layout_review_file", "layout_review_sha256", "layout_review_identity_sha256"]) delete value.record[field];
  for (const name of [value.decisionFile, value.receiptFile]) {
    const path = join(value.projectRoot, name);
    const document = JSON.parse(await readFile(path, "utf8"));
    for (const field of ["layout_review_file", "layout_review_sha256", "layout_review_identity_sha256"]) delete document[field];
    await writeFile(path, JSON.stringify(document));
  }
  const errors = []; validateLayoutAnnotationConfirmation(value.record, value.context, errors); assert.deepEqual(errors, []);
  const path = join(value.projectRoot, value.record.layout_nodes_file);
  const nodes = JSON.parse(await readFile(path, "utf8")); nodes.layout_nodes[0].target_bounds.x += 10;
  await writeFile(path, JSON.stringify(nodes));
  const tampered = []; validateLayoutAnnotationConfirmation(value.record, value.context, tampered);
  assert(tampered.some((error) => error.includes("重算") || error.includes("不一致")), tampered.join("；"));
});
test("可选网页拒绝空路径与决议绑定不一致", async () => {
  const empty = []; validateLayoutAnnotationConfirmation(confirmation({ layout_review_file: "" }), context, empty); assert(empty.some((error) => error.includes("layout_review_file")));
  const partial = confirmation(); delete partial.layout_review_file;
  const partialErrors = []; validateLayoutAnnotationConfirmation(partial, context, partialErrors); assert.deepEqual(partialErrors, []);
  const value = await fileBackedConfirmation();
  const path = join(value.projectRoot, value.receiptFile); const receipt = JSON.parse(await readFile(path, "utf8")); delete receipt.layout_review_file; await writeFile(path, JSON.stringify(receipt));
  const mismatch = []; validateLayoutAnnotationConfirmation(value.record, value.context, mismatch); assert(mismatch.some((error) => error.includes("layout_review_file")));
});
