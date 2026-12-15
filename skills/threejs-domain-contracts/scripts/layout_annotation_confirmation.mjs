#!/usr/bin/env node

/**
 * LAYOUT 阶段 B 独立布局确认合同。
 *
 * 拆解确认、布局候选和人工布局确认是三个串行身份。确认门会把实际
 * review.html、layout-nodes.json、布局决策副本、PNG、参考图和 proposal
 * 的实际结构和内容后放行；摘要仅作为可选追踪信息。
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { decodePngRgba } from "../../threejs-game-asset-integration/scripts/effect_image_raster.mjs";
import { deriveAutomaticLayoutFacts, deriveLayoutNodesFromDecompositionElements, validateLayoutAnnotationPng } from "../../threejs-game-asset-integration/scripts/layout_annotation_contract.mjs";
import { validateDecompositionElements } from "../../threejs-game-asset-integration/scripts/decomposition-elements.mjs";
import { validateAutomaticLayoutDecision } from "../../threejs-game-asset-integration/scripts/automatic-layout-decision.mjs";
import { readAndValidateLayoutReviewPayload, validateLayoutNodesDocument } from "../../threejs-game-asset-integration/scripts/layout_review_bundle.mjs";

export const LAYOUT_ANNOTATION_CONFIRMATION_SCHEMA = "layout-annotation-confirmation/1.0";
const REQUIRED_FIELDS = [
  "confirmation_schema", "confirmation_id", "status", "confirmation_mode",
  "layout_annotation_file", "layout_annotation_width", "layout_annotation_height",
  "layout_annotation_schema", "layout_annotation_layout", "layout_nodes_file",
  "decomposition_confirmation_id", "layout_decision_file", "layout_decision_id", "scene_id", "state_id",
  "user_original_text", "decision_record_file", "user_decision_receipt_file", "accepted_at",
];
const DECISION_BINDING_FIELDS = [
  "layout_annotation_file", "layout_nodes_file",
  "decomposition_confirmation_id", "layout_decision_file", "layout_decision_id", "scene_id", "state_id", "user_statement", "accepted_at",
];

/** 判断普通对象。 */
function isObject(value) { return value !== null && typeof value === "object" && !Array.isArray(value); }

/** 判断非空字符串。 */
function nonEmptyString(value) { return typeof value === "string" && value.trim().length > 0; }

/** 生成稳定 JSON。 */
function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (isObject(value)) return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  const encoded = JSON.stringify(value);
  return encoded === undefined ? "null" : encoded;
}

/** 计算 SHA-256。 */
function sha256(value) { return `sha256:${createHash("sha256").update(value).digest("hex")}`; }

/** 计算不含自引用字段的布局确认身份。 */
export function computeLayoutAnnotationConfirmationSha256(record = {}) { const payload = { ...record }; delete payload.confirmation_sha256; return sha256(canonicalJson(payload)); }

/** 保留历史摘要生成接口供记录端输出；确认验收不依赖该摘要。 */
export function computeLayoutUserMessageSha256(text) { return sha256(String(text ?? "")); }

/** 限制确认文件路径落在项目内，并允许尚未创建的直接子路径。 */
function safeProjectPath(projectRoot, value) {
  if (!nonEmptyString(projectRoot) || !nonEmptyString(value) || isAbsolute(value)) return null;
  const root = resolve(projectRoot); const candidate = resolve(root, value); const lexical = relative(root, candidate);
  if (!lexical || lexical === ".." || lexical.startsWith("..\\") || lexical.startsWith("../") || isAbsolute(lexical)) return null;
  const real = (path) => { try { return realpathSync(path); } catch { return null; } };
  const realRoot = real(root); const realCandidate = real(candidate);
  if (realRoot && realCandidate) { const realRelative = relative(realRoot, realCandidate); if (realRelative === ".." || realRelative.startsWith("..\\") || realRelative.startsWith("../") || isAbsolute(realRelative)) return null; }
  return candidate;
}

/** 安全读取确认关联文件；文件路径、存在性和 JSON 结构承担实际校验。 */
function readBoundFile(projectRoot, file, label, errors, parseJson = false) {
  const path = safeProjectPath(projectRoot, file);
  if (!path || !existsSync(path) || !statSync(path).isFile()) { errors.push(`${label} 文件不存在或路径越界`); return null; }
  const bytes = readFileSync(path);
  if (!parseJson) return { bytes };
  try { return { bytes, json: JSON.parse(bytes.toString("utf8")) }; } catch (error) { errors.push(`${label} 不是合法 JSON：${error.message}`); return null; }
}

/** 校验决定/receipt 的用户解除语义，并要求它们绑定新的审阅工件身份。 */
function validateLayoutDecisionDocument(document, record, label, errors, receipt = false) {
  if (!isObject(document)) { errors.push(`${label} 必须是 JSON 对象并明确确认当前布局图`); return; }
  const required = ["author_role", "resolution_status", "resolved_from", ...DECISION_BINDING_FIELDS, ...(receipt ? ["message_id", "thread_id", "resolution_id"] : ["confirmation_id", "confirmation_mode"])];
  for (const field of required) if (!nonEmptyString(document[field])) errors.push(`${label}.${field} 必须是非空值`);
  if (document.author_role !== "user" || document.resolution_status !== "resolved" || document.resolved_from !== "USER_INPUT_REQUIRED") errors.push(`${label} 必须是 user 解除 USER_INPUT_REQUIRED 的 resolved 记录`);
  if (!receipt && (document.status !== "accepted" || document.confirmation_mode !== "manual")) errors.push(`${label} 必须是 accepted/manual 布局决定`);
  for (const [field, expected] of DECISION_BINDING_FIELDS.map((field) => [field, field === "user_statement" ? record.user_original_text : record[field]])) if (expected !== undefined && document[field] !== expected) errors.push(`${label}.${field} 未绑定布局确认记录`);
  // 决定与回执必须同时省略网页或绑定同一网页，不能只在一端声明。
  if (Object.hasOwn(document, "layout_review_file") !== Object.hasOwn(record, "layout_review_file") || document.layout_review_file !== record.layout_review_file) errors.push(`${label}.layout_review_file 未绑定布局确认记录`);
  if (["layout_review_sha256", "layout_review_identity_sha256"].some((field) => Object.hasOwn(document, field)) && !Object.hasOwn(document, "layout_review_file")) errors.push(`${label} 网页身份字段必须绑定审阅页文件`);
  if (!receipt && document.confirmation_id !== record.confirmation_id) errors.push(`${label}.confirmation_id 未绑定当前布局确认`);
  if (nonEmptyString(document.user_statement) && document.user_statement !== record.user_original_text) errors.push(`${label}.user_statement 与 user_original_text 不一致`);
  if (nonEmptyString(document.accepted_at) && Number.isNaN(Date.parse(document.accepted_at))) errors.push(`${label}.accepted_at 必须是合法时间`);
  if (nonEmptyString(document.accepted_at) && document.accepted_at !== record.accepted_at) errors.push(`${label}.accepted_at 未绑定布局确认时间`);
}

/** 只从绑定 proposal 与 layout-decision 重新推导几何，不能信任工件自报 bounds。 */
function expectedLayout(proposal, decisionDocument, record, nodesDocument, errors, label) {
  const elements = proposal?.decomposition_elements;
  if (!Array.isArray(elements) || !isObject(nodesDocument?.viewport)) {
    errors.push(`${label} 缺少绑定 proposal.decomposition_elements 或冻结 viewport，无法重算布局`);
    return null;
  }
  const decisionErrors = [];
  const decisions = validateAutomaticLayoutDecision(decisionDocument, {
    elements,
    sceneId: record.scene_id,
    stateId: record.state_id,
    decompositionConfirmationId: record.decomposition_confirmation_id,
  }, decisionErrors, `${label}.layout_decision`);
  errors.push(...decisionErrors);
  if (!decisions) return null;
  try {
    const layoutNodes = deriveLayoutNodesFromDecompositionElements(elements, nodesDocument.viewport, {
      alignmentDecisions: decisions,
      sceneId: record.scene_id,
      stateId: record.state_id,
    });
    const facts = deriveAutomaticLayoutFacts(layoutNodes, nodesDocument.viewport, {
      sceneId: record.scene_id,
      stateId: record.state_id,
    });
    return { layoutNodes, facts };
  } catch (error) {
    errors.push(`${label} 无法从绑定 proposal 与 layout_decision 重建布局事实：${error.message}`);
    return null;
  }
}

/** 读取提案中用于验证父级/语义的区域边界；不从布局节点反推拆解区域。 */
function proposalRegions(proposal) {
  const regions = proposal?.technical_analysis?.regions;
  if (!Array.isArray(regions)) return [];
  return regions.map((region) => ({ id: region?.region_id, scene_id: region?.scene_id, state_id: region?.state_id, bounds: region?.bounds }));
}

/** 读取布局节点的真实元素几何，兼容节点文档中的 target_bounds/bounds 同义位置。 */
function nodeBounds(node) { return node?.target_bounds ?? node?.targetBounds ?? node?.bounds; }

/** 校验手工布局节点逐项继承 proposal 身份，并使用重算后的派生 bounds。 */
function validateLayoutNodesAgainstProposal(proposal, nodesDocument, expectedLayoutNodes, context, errors, label) {
  const elements = proposal?.decomposition_elements;
  const regions = proposalRegions(proposal);
  const elementErrors = [];
  const elementById = validateDecompositionElements(elements, regions, nodesDocument?.viewport ?? context.viewport, `${label}.proposal.decomposition_elements`, elementErrors);
  errors.push(...elementErrors);
  if (!(elementById instanceof Map) || elementById.size !== elements?.length) return;
  const actualNodes = Array.isArray(nodesDocument?.layout_nodes) ? nodesDocument.layout_nodes : [];
  if (actualNodes.length !== elements.length) { errors.push(`${label}.layout_nodes 必须与 proposal.decomposition_elements 数量一致`); return; }
  for (const [index, element] of elements.entries()) {
    const node = actualNodes[index];
    const expectedNode = expectedLayoutNodes?.[index];
    const expectedBounds = expectedNode?.target_bounds;
    const expectedContainer = element.element_type === "container";
    const expectedEmpty = expectedContainer && element.empty_container === true;
    if (!node || !expectedNode) { errors.push(`${label}.layout_nodes[${index}] 缺少 proposal 派生节点或事实`); continue; }
    const mismatchedFields = [];
    // 逐字段记录漂移原因，确认错误可直接指出是语义、身份还是派生几何未继承。
    const compare = (field, actual, expected) => { if (canonicalJson(actual ?? null) !== canonicalJson(expected ?? null)) mismatchedFields.push(field); };
    compare("layout_node_id", node.layout_node_id, element.element_id);
    compare("element_id", node.element_id, element.element_id);
    compare("element_type", node.element_type, element.element_type);
    compare("render_kind", node.render_kind, expectedNode.render_kind);
    compare("is_container", node.is_container, expectedContainer);
    compare("empty_container", node.empty_container, expectedEmpty);
    compare("parent_layout_node_id", node.parent_layout_node_id, element.parent_element_id);
    compare("parent_element_id", node.parent_element_id, element.parent_element_id);
    compare("target_bounds", nodeBounds(node), expectedBounds);
    compare("scene_id", node.scene_id, element.scene_id);
    compare("state_id", node.state_id, element.state_id);
    compare("component_id", node.component_id, element.component_id);
    compare("placement_id", node.placement_id, element.placement_id);
    compare("semantic_grouping", node.semantic_grouping, element.semantic_grouping);
    compare("ui_layout", node.ui_layout, element.ui_layout);
    compare("axis_alignment", node.axis_alignment, expectedNode.axis_alignment);
    compare("center_alignment", node.center_alignment, expectedNode.center_alignment);
    compare("layout_execution", node.layout_execution, expectedNode.layout_execution);
    if (mismatchedFields.length > 0) errors.push(`${label}.layout_nodes[${index}] 的 ${mismatchedFields.join("、")} 未逐项继承 proposal 身份/语义，或目标 bounds 与绑定 decision 重算结果不一致`);
  }
}

/** 校验 PNG、真实 proposal、决策和节点文档；HTML 不是重算布局的前提。 */
function validateLayoutCandidateFiles(record, context, files, image, errors, label) {
  const { review, nodes, layoutDecision } = files;
  if (!nodes || !image || !layoutDecision) return;
  const expected = { projectRoot: context.projectRoot, sceneId: record.scene_id, stateId: record.state_id, decompositionConfirmationId: record.decomposition_confirmation_id, layoutDecisionId: record.layout_decision_id, referenceFile: context.referenceFile ?? context.reference_file, proposalFile: context.proposalFile ?? context.proposal_file };
  // 来源必须由上游人工拆解确认提供，不能由可选网页自行指定。
  const proposal = readBoundFile(context.projectRoot, expected.proposalFile, label + ".proposal", errors, true);
  readBoundFile(context.projectRoot, expected.referenceFile, label + ".reference", errors);
  let nodesDocument;
  try { nodesDocument = JSON.parse(nodes.bytes.toString("utf8")); }
  catch (error) { errors.push(label + ".layout_nodes 不是合法 JSON：" + error.message); return; }
  let expectedFacts = null;
  if (proposal?.json && layoutDecision?.json) {
    const rebuilt = expectedLayout(proposal.json, layoutDecision.json, record, nodesDocument, errors, label);
    if (rebuilt) {
      validateLayoutNodesAgainstProposal(proposal.json, nodesDocument, rebuilt.layoutNodes, context, errors, label);
      expectedFacts = rebuilt.facts;
    }
  } else {
    errors.push(label + " 缺少可用 proposal 或 layout decision，无法复算最终布局几何");
  }
  const nodeErrors = [];
  validateLayoutNodesDocument(nodesDocument, { ...expected, layoutNodes: expectedFacts?.filter((node) => node.is_root_container !== true), rootNodes: expectedFacts?.filter((node) => node.is_root_container === true) }, nodeErrors, label + ".layout_nodes");
  errors.push(...nodeErrors);
  // 不依赖调用方提供节点，直接核对 PNG 内的实际事实与同批文档。
  try {
    const annotationMetadata = decodePngRgba(image.bytes).metadata;
    const documentFacts = [...nodesDocument.layout_nodes, ...nodesDocument.root_nodes];
    if (!Array.isArray(annotationMetadata?.nodes) || canonicalJson(annotationMetadata.nodes) !== canonicalJson(documentFacts)) errors.push(label + " layout-nodes.json 与标准 PNG 的实际布局 facts 不一致");
  } catch (error) { errors.push(label + " 无法读取标准 PNG 布局 facts：" + error.message); }
  if (review) {
    const payload = readAndValidateLayoutReviewPayload(review.bytes, nodes.bytes, expected, errors, label);
    if (!payload) return;
    const bindings = payload.bindings;
    for (const [field, actual] of [["layout_annotation_file", bindings.annotation?.file], ["layout_nodes_file", bindings.nodes?.file], ["layout_decision_file", bindings.decision?.file]]) {
      if (actual !== record[field]) errors.push(label + "." + field + " 未绑定确认记录");
    }
  }
}

/** 校验独立布局确认；布局阶段必须提供上游拆解和完整审阅页上下文。 */
export function validateLayoutAnnotationConfirmation(record, context = {}, errors = [], label = "layout_annotation_confirmation") {
  if (!isObject(record)) { errors.push(`${label} 必须是对象；LAYOUT 最终门缺少独立布局确认`); return null; }
  for (const field of REQUIRED_FIELDS) if (!Object.hasOwn(record, field)) errors.push(`${label}.${field} 必须存在`);
  for (const field of ["confirmation_id", "confirmation_mode", "layout_annotation_file", "layout_annotation_schema", "layout_annotation_layout", "layout_nodes_file", "decomposition_confirmation_id", "layout_decision_file", "layout_decision_id", "scene_id", "state_id", "user_original_text", "decision_record_file", "user_decision_receipt_file", "accepted_at"]) if (!nonEmptyString(record[field])) errors.push(`${label}.${field} 必须是非空字符串`);
  // 只允许完整省略网页，部分声明或空路径均视为错误。
  const hasReview = Object.hasOwn(record, "layout_review_file");
  if (hasReview && (!nonEmptyString(record.layout_review_file) || !/\.html?$/i.test(record.layout_review_file))) errors.push(`${label}.layout_review_file 必须是有效 HTML 路径`);
  if (!hasReview && ["layout_review_sha256", "layout_review_identity_sha256"].some((field) => Object.hasOwn(record, field))) errors.push(`${label} 网页身份字段必须绑定审阅页文件`);
  if (record.confirmation_schema !== LAYOUT_ANNOTATION_CONFIRMATION_SCHEMA) errors.push(`${label}.confirmation_schema 必须为 ${LAYOUT_ANNOTATION_CONFIRMATION_SCHEMA}`);
  if (record.layout_annotation_schema !== "layout-annotation/png/1") errors.push(`${label}.layout_annotation_schema 必须为 layout-annotation/png/1`);
  if (record.layout_annotation_layout !== "image-plus-right-panel") errors.push(`${label}.layout_annotation_layout 必须为 image-plus-right-panel`);
  if (nonEmptyString(record.accepted_at) && Number.isNaN(Date.parse(record.accepted_at))) errors.push(`${label}.accepted_at 必须是合法时间`);
  for (const field of ["layout_annotation_width", "layout_annotation_height"]) if (!Number.isInteger(record[field]) || record[field] <= 0) errors.push(`${label}.${field} 必须是正整数`);
  if (record.status !== "accepted" || record.confirmation_mode !== "manual") errors.push(`${label} 必须是 manual accepted`);
  for (const [field, expected] of [["scene_id", context.sceneId ?? context.scene_id], ["state_id", context.stateId ?? context.state_id], ["decomposition_confirmation_id", context.decompositionConfirmationId ?? context.decomposition_confirmation_id]]) if (expected !== undefined && record[field] !== expected) errors.push(`${label}.${field} 未绑定当前串行上游身份`);
  if (nonEmptyString(context.decompositionConfirmationId) && record.confirmation_id === context.decompositionConfirmationId) errors.push(`${label}.confirmation_id 必须独立于拆解确认 ID`);
  if (context.checkFiles === true && nonEmptyString(context.projectRoot)) {
    const image = readBoundFile(context.projectRoot, record.layout_annotation_file, `${label}.layout_annotation`, errors);
    const review = hasReview ? readBoundFile(context.projectRoot, record.layout_review_file, `${label}.layout_review`, errors) : null;
    const nodes = readBoundFile(context.projectRoot, record.layout_nodes_file, `${label}.layout_nodes`, errors);
    const layoutDecision = readBoundFile(context.projectRoot, record.layout_decision_file, `${label}.layout_decision`, errors, true);
    const decision = readBoundFile(context.projectRoot, record.decision_record_file, `${label}.decision_record`, errors, true);
    const receipt = readBoundFile(context.projectRoot, record.user_decision_receipt_file, `${label}.user_decision_receipt`, errors, true);
    if (image) {
      const checkErrors = [];
      // 文件门随后会从 bound proposal/decision 重算 facts；这里不采用调用方提供的生成节点对象。
      const validated = validateLayoutAnnotationPng(image.bytes, { sceneId: record.scene_id, stateId: record.state_id, decompositionConfirmationId: record.decomposition_confirmation_id, layoutDecisionId: record.layout_decision_id }, checkErrors, label);
      errors.push(...checkErrors);
      if (validated) { if (validated.decoded.width !== record.layout_annotation_width || validated.decoded.height !== record.layout_annotation_height) errors.push(`${label} 尺寸与确认记录不一致`); if (validated.metadata.schema !== record.layout_annotation_schema || validated.metadata.layout !== record.layout_annotation_layout) errors.push(`${label} schema/layout 与确认记录不一致`); }
    }
    let nodesDocument = null;
    if (nodes) {
      try { nodesDocument = JSON.parse(nodes.bytes.toString("utf8")); } catch (error) { errors.push(`${label}.layout_nodes 不是合法 JSON：${error.message}`); }
    }
    if (layoutDecision) {
      if (layoutDecision.json?.decision_id !== record.layout_decision_id) errors.push(`${label}.layout_decision.decision_id 未绑定确认记录`);
    }
    if (nodes && image && layoutDecision) validateLayoutCandidateFiles(record, context, { review, nodes, layoutDecision }, image, errors, `${label}.layout_candidate`);
    if (decision) validateLayoutDecisionDocument(decision.json, record, `${label}.decision_record`, errors);
    if (receipt) validateLayoutDecisionDocument(receipt.json, record, `${label}.user_decision_receipt`, errors, true);
  }
  return record;
}
