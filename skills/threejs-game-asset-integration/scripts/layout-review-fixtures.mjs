import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { buildLayoutNodesDocument, buildLayoutReviewBindings, renderLayoutReviewBundle, serializeJson } from "./layout_review_bundle.mjs";
import { deriveAutomaticLayoutFacts, deriveLayoutNodesFromDecompositionElements, renderLayoutAnnotation } from "./layout_annotation_contract.mjs";


/** 为场景布局确认写入五件真实审阅产物及其用户决定链。 */
export async function writeLayoutReviewFixtureArtifacts(root, manifest) {
  const sceneContract = manifest.scene_reconstruction_contract;
  const decomposition = sceneContract?.layout_decomposition;
  const layoutAnnotation = decomposition?.layout_annotation;
  const layoutConfirmation = decomposition?.layout_annotation_confirmation;
  const target = sceneContract?.target_conditions;
  const canvas = manifest.coverage_audit?.canvases?.find((item) => item.scene_id === target?.scene_id && item.state_id === target?.state_id);
  const upstream = manifest.coverage_audit?.regions?.find((item) => item.scene_id === target?.scene_id && item.state_id === target?.state_id)?.confirmation ?? sceneContract.visual_decomposition_confirmation;
  if (!decomposition || !Array.isArray(decomposition.layout_nodes) || !layoutAnnotation || !layoutConfirmation || !target || !canvas || !upstream) return;

  const originalBytes = await readFile(join(root, manifest.reference_target.original_file));
  const proposal = JSON.parse(await readFile(join(root, upstream.proposal_file), "utf8"));
  const safeAreaNodes = decomposition.layout_nodes.filter((node) => node.parent_layout_node_id === "safe-area" || node.ui_layout?.position_reference_id === "safe-area");
  const safeAreaBounds = safeAreaNodes[0]?.[safeAreaNodes[0].parent_layout_node_id === "safe-area" ? "parent_target_bounds" : "reference_target_bounds"];
  const layoutDecision = {
    decision_schema: "automatic-layout-decision/1.0", decision_id: layoutAnnotation.layout_decision_id, decision_method: "visual-judgement", scene_id: target.scene_id, state_id: target.state_id, decomposition_confirmation_id: upstream.confirmation_id, ...(safeAreaBounds ? { safe_area_bounds: { ...safeAreaBounds } } : {}),
    elements: decomposition.layout_nodes.map((node) => ({ element_id: node.element_id ?? node.layout_node_id, horizontal_alignment: node.axis_alignment.horizontal, vertical_alignment: node.axis_alignment.vertical, ...(node.center_alignment !== undefined ? { center_alignment: node.center_alignment } : {}) })),
  };
  // 文件级测试工件必须复用正式布局推导链，不能把 layout_nodes 自报坐标当作事实来源。
  const alignmentDecisions = new Map(layoutDecision.elements.map((item) => [item.element_id, { horizontal: item.horizontal_alignment, vertical: item.vertical_alignment, ...(item.center_alignment !== undefined ? { center_alignment: item.center_alignment } : {}) }]));
  if (layoutDecision.safe_area_bounds) alignmentDecisions.safeAreaBounds = layoutDecision.safe_area_bounds;
  const layoutNodes = deriveLayoutNodesFromDecompositionElements(proposal.decomposition_elements, canvas, { alignmentDecisions, sceneId: target.scene_id, stateId: target.state_id });
  const facts = deriveAutomaticLayoutFacts(layoutNodes, canvas, { sceneId: target.scene_id, stateId: target.state_id });
  const layoutDecisionBytes = Buffer.from(`${JSON.stringify(layoutDecision, null, 2)}\n`);
  const layoutDecisionPath = join(root, layoutAnnotation.layout_decision_file);
  await mkdir(dirname(layoutDecisionPath), { recursive: true });
  await writeFile(layoutDecisionPath, layoutDecisionBytes);
  const rendered = renderLayoutAnnotation(originalBytes, canvas, facts, { sceneId: target.scene_id, stateId: target.state_id, decompositionConfirmationId: upstream.confirmation_id, layoutDecisionId: layoutDecision.decision_id });
  const layoutPath = join(root, layoutAnnotation.layout_annotation_file);
  await writeFile(layoutPath, rendered.bytes);
  const layoutNodesFile = "evidence/v2/layout-nodes.json";
  const layoutReviewFile = "evidence/v2/review.html";
  const layoutContext = { projectRoot: root, viewport: target.viewport, sceneId: target.scene_id, stateId: target.state_id, decompositionConfirmationId: upstream.confirmation_id, proposalFile: upstream.proposal_file, referenceFile: manifest.reference_target.original_file, layoutDecisionId: layoutDecision.decision_id };
  const nodesDocument = buildLayoutNodesDocument(facts, layoutContext);
  const nodesBytes = serializeJson(nodesDocument);
  const reviewBindings = buildLayoutReviewBindings({ annotationFile: layoutAnnotation.layout_annotation_file, nodesFile: layoutNodesFile, decisionFile: layoutAnnotation.layout_decision_file }, { ...layoutContext });
  const reviewBytes = renderLayoutReviewBundle({ nodesDocument, bindings: reviewBindings, originalBytes, annotationBytes: rendered.bytes, nodesBytes, decisionBytes: layoutDecisionBytes });
  await writeFile(join(root, layoutNodesFile), nodesBytes);
  await writeFile(join(root, layoutReviewFile), reviewBytes);
  Object.assign(layoutAnnotation, { layout_annotation_width: rendered.width, layout_annotation_height: rendered.height, layout_annotation_schema: rendered.metadata.schema, layout_annotation_layout: rendered.metadata.layout, layout_review_file: layoutReviewFile, layout_nodes_file: layoutNodesFile, decomposition_confirmation_id: upstream.confirmation_id, scene_id: target.scene_id, state_id: target.state_id, layout_node_ids: decomposition.layout_nodes.map((node) => node.layout_node_id) });
  const userText = layoutConfirmation.user_original_text;
  const binding = { layout_annotation_file: layoutAnnotation.layout_annotation_file, layout_annotation_width: rendered.width, layout_annotation_height: rendered.height, layout_annotation_schema: rendered.metadata.schema, layout_annotation_layout: rendered.metadata.layout, layout_review_file: layoutReviewFile, layout_nodes_file: layoutNodesFile, decomposition_confirmation_id: layoutAnnotation.decomposition_confirmation_id, layout_decision_file: layoutAnnotation.layout_decision_file, layout_decision_id: layoutAnnotation.layout_decision_id, scene_id: layoutAnnotation.scene_id, state_id: layoutAnnotation.state_id, user_statement: userText, accepted_at: layoutConfirmation.accepted_at };
  const decision = { author_role: "user", resolution_status: "resolved", resolved_from: "USER_INPUT_REQUIRED", status: "accepted", confirmation_mode: "manual", confirmation_id: layoutConfirmation.confirmation_id, ...binding };
  const decisionBytes = Buffer.from(`${JSON.stringify(decision, null, 2)}\n`);
  const decisionPath = join(root, layoutConfirmation.decision_record_file);
  await mkdir(dirname(decisionPath), { recursive: true });
  await writeFile(decisionPath, decisionBytes);
  const receipt = { message_id: `message-${layoutConfirmation.confirmation_id}`, thread_id: "thread-layout", resolution_id: `resolution-${layoutConfirmation.confirmation_id}`, author_role: "user", resolution_status: "resolved", resolved_from: "USER_INPUT_REQUIRED", ...binding };
  const receiptBytes = Buffer.from(`${JSON.stringify(receipt, null, 2)}\n`);
  const receiptPath = join(root, layoutConfirmation.user_decision_receipt_file);
  await mkdir(dirname(receiptPath), { recursive: true });
  await writeFile(receiptPath, receiptBytes);
  Object.assign(layoutConfirmation, { ...binding });
}
