import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import test from 'node:test';
import { initializeWork } from '../../skills/app-workflow-control/scripts/runtime/workflow.mjs';
import { withWorkLock } from '../../skills/app-workflow-control/scripts/runtime/work-lock.mjs';
import { createFixture, projectGrillingFixture, put, readWork } from './controller-fixture.mjs';
import { withChatMcp } from './workshop-mcp-fixture.mjs';
import { setup } from './stage5-review-fixture.mjs';

/** 所有决定都从真实待审工作项开始。 */
async function project(t) {
  const { repo, workPath } = await createFixture({ type: 'PROJECT' });
  t.after(() => rm(repo, { recursive: true, force: true }));
  return { projectPath: repo, workItemPath: workPath };
}

/** 按查询结果精确选择当前轮次，不能通过标题、令牌或列表下标提交。 */
async function pending(call, scope, kind = 'concept') {
  const result = await call('read_workshop_chat', scope);
  const matches = result.reviews.filter((row) => row.kind === kind && row.pending);
  assert.equal(matches.length, 1, JSON.stringify(result));
  const { targetId } = matches[0];
  assert.match(targetId, /^[A-Za-z0-9_-]+$/);
  assert.doesNotMatch(JSON.stringify(result), /"token"|editorSession|inlineText|reviewBodyHtml|claimId/);
  return { ...scope, targetId };
}

/** 展示项目后通过卡片自己的标识打开子审阅。 */
async function concept(call, scope, source = { conceptText: '帮助家人共享待办。' }) {
  const card = await call('show_app_workshop', { ...scope, review: 'stage1_concept_review', ...source });
  const { snapshot } = await call('open_workshop_inline_review', { editorId: card.editorSession,
    workItemPath: scope.workItemPath, reviewId: card.focusReviewId });
  return { card, snapshot };
}

/** 仅模拟宿主答复，模型可提交的提议中没有此字段。 */
function accept(fields = {}) {
  return { action: 'accept', content: { confirm: true, ...fields } };
}

const request = 'request_workshop_chat_review';
const inspect = 'read_workshop_chat';

test('普通聊天和暂停、跳过、继续均只读，缺少表单能力和伪造确认均不能签署', async (t) => {
  const scope = await project(t);
  const { projectPath: repo } = scope;
  for (const capabilities of [{}, { elicitation: { url: {} } }]) {
    await withChatMcp(repo, async (call) => {
      await concept(call, scope);
      const target = await pending(call, scope);
      const before = await call('read_workshop_history', scope);
      for (const purpose of ['inspect', 'pause', 'skip', 'continue']) {
        const reply = await call(inspect, { ...scope, purpose });
        assert.equal(reply.reviews[0].decision, 'PENDING');
        assert.notEqual(reply.status, 'claim');
      }
      const proposal = { ...target, intent: 'approve' };
      for (const field of ['decision', 'userMessageRef', 'confirm', 'token', 'decisionSource', 'approval']) {
        await call(request, { ...proposal, [field]: 'codex-elicitation:' + randomUUID() }, /不支持的参数/);
      }
      await call(request, { ...proposal, selectionDetails: { confirm: true } }, /无效字段/);
      await call(request, { ...proposal, feedback: '还要修改' }, /不能和批准/);
      const result = await call(request, proposal);
      assert.equal(result.status, 'card-required');
      assert.equal(result.recorded, false);
      assert.deepEqual(await call('read_workshop_history', scope), before);
      assert.deepEqual(await pending(call, scope), target);
    }, { capabilities });
  }
});

test('无表单时代理可逐题确认，保留真实渠道和单次交接，撤回须核对原范围', async (t) => {
  const scope = await project(t);
  await withChatMcp(scope.projectPath, async (call) => {
    const { snapshot } = await concept(call, scope, { conceptText: '选定集合地点。\n\n### 单选：地点\n- 港口（推荐）\n- 车站' });
    const target = await pending(call, scope);
    const proposal = { ...target, intent: 'approve', delegated: true };
    const choiceAnswers = [{ groupId: 'q1', optionIds: ['o2'] }];
    await call(request, { ...proposal, delegated: 'true' }, /delegated/);
    await call(request, proposal, /每一项选择/);
    await call(request, { ...proposal, choiceAnswers: [{ groupId: 'q1', optionIds: ['o3'] }] }, /无效/);
    const input = { ...proposal, choiceAnswers };
    const edit = { editorId: snapshot.editorSession, draftId: randomUUID() };
    await call('set_workshop_review_editing', { ...edit, editing: true });
    assert.equal((await call(request, input)).status, 'editing');
    await call('set_workshop_review_editing', { ...edit, editing: false });
    const result = await call(request, input);
    assert.equal(result.decision, 'APPROVED');
    assert.equal(result.decisionSource, 'agent');
    assert.match(result.approval.userMessageRef, /^codex-agent:/);
    assert.deepEqual(result.choiceAnswers, choiceAnswers);
    const repeated = await call(request, input);
    assert.equal(repeated.status, 'already-decided');
    assert.equal(repeated.workshopContinuation.requestId, result.workshopContinuation.requestId);
    assert.equal((await call(request, { ...proposal, choiceAnswers: [{ groupId: 'q1', optionIds: ['o1'] }] })).status, 'conflict');
    const old = await call('call_workshop_inline_review', { editorId: snapshot.editorSession, name: 'submit_stage1_concept_review',
      arguments: { token: snapshot.token, decision: 'APPROVED', choiceAnswers } }, /已在聊天|已有审阅决定/);
    assert.equal(old.diagnostic.code, 'REVIEW_DECIDED');
    const history = await call('read_workshop_history', scope);
    assert.equal(history.records[0].decisionSource, 'agent');

    // 撤回按已决定的版本和原因预览，不允许预览后更换原因。
    const { targetId } = await call(inspect, { ...scope, purpose: 'revise' });
    const revise = { ...scope, targetId, intent: 'revise', delegated: true, feedback: '改为线上集合' };
    const preview = await call(request, revise);
    assert.equal(preview.status, 'preview');
    assert.match(preview.impact, /线上集合/);
    assert.equal((await call(inspect, scope)).reviews[0].decision, 'APPROVED');
    const apply = { ...revise, impactId: preview.impactId };
    await call(request, { ...apply, feedback: '撤回其他选项' }, /预览/);
    assert.equal((await call(request, apply)).status, 'reset');
    assert.equal((await call(request, input)).status, 'stale');
    const next = await pending(call, scope);
    const rejected = await call(request, { ...next, delegated: true, intent: 'revise', feedback: '补充时间' });
    assert.equal(rejected.decision, 'REJECTED');
    assert.equal(rejected.decisionSource, 'agent');
    assert.equal(rejected.feedback, '补充时间');
  }, { capabilities: {}, compact: true });
});

test('取消、拒绝、未勾选和非法回复不修改当前版本，原生确认只签一次并可走完整立项门禁', async (t) => {
  const scope = await project(t);
  const { projectPath: repo, workItemPath } = scope;
  await withChatMcp(repo, async (call, enqueue) => {
    const { card, snapshot } = await concept(call, scope);
    const target = await pending(call, scope);
    const input = { ...target, intent: 'approve' };
    // 聊天在表单打开时被停止，宿主晚到的勾选不能落盘，也不能阻塞同一轮重试。
    const before = await call('read_workshop_history', scope);
    enqueue((_form, cancel) => {
      cancel();
      return accept();
    });
    assert.equal(await call(request, input), undefined);
    assert.deepEqual(await call('read_workshop_history', scope), before);
    for (const action of ['decline', 'cancel']) {
      enqueue({ action });
      assert.equal((await call(request, input)).status, 'cancelled');
    }
    for (const answer of [accept({ confirm: false }), accept({ token: snapshot.token }), { action: 'accept', content: {} }]) {
      enqueue(answer);
      await call(request, input, /核对|勾选|表单/);
    }
    assert.deepEqual(await pending(call, scope), target);
    enqueue(async (form) => {
      assert.match(form.message, /帮助家人共享待办/);
      assert.ok(!JSON.stringify(form).includes(snapshot.token));
      // 重复提交在等待期间不应向用户再弹一次确认。
      assert.equal((await call(request, input)).status, 'awaiting-confirmation');
      return accept();
    });
    const result = await call(request, input);
    assert.equal(result.decision, 'APPROVED');
    assert.equal(result.recorded, true);
    assert.equal(result.decisionSource, 'chat');
    assert.match(result.approval.userMessageRef, /^codex-elicitation:/);
    assert.equal(result.workshopContinuation.status, 'registered');
    assert.ok(!JSON.stringify(result).includes(snapshot.token));
    const update = await call('read_workshop_refresh', { editorId: card.editorSession, revision: 0 });
    assert.ok(update.revision > 0 && !update.focusReviewId);
    assert.deepEqual(update.reviewChange, { workItemPath, reviewVersion: snapshot.reviewVersion });
    const second = await call(request, input);
    assert.equal(second.status, 'already-decided');
    assert.equal(second.workshopContinuation.requestId, result.workshopContinuation.requestId);
    // 原卡未收到刷新通知前再次点击，无论内容是否相同，都不能再发一次交接。
    for (const args of [{ decision: 'APPROVED' }, { decision: 'REJECTED', feedback: '旧窗口提交' }]) {
      const old = await call('call_workshop_inline_review', { editorId: snapshot.editorSession, name: 'submit_stage1_concept_review',
        arguments: { ...args, token: snapshot.token } }, /已在聊天|已有审阅决定/);
      assert.equal(old.stale, true);
      assert.equal(old.diagnostic.code, 'REVIEW_DECIDED');
    }
    const conflict = await call(request, { ...target, intent: 'revise', feedback: '修改协作流程' });
    assert.equal(conflict.status, 'conflict');
    const lookup = await call('read_stage1_concept_review', scope);
    assert.deepEqual(lookup.approval, result.approval);
    const history = await call('read_workshop_history', scope);
    assert.equal(history.records.length, 1);
    assert.equal(history.records[0].decisionSource, 'chat');
    const resume = await call(inspect, { ...scope, purpose: 'continue' });
    assert.equal(resume.status, 'claim');
    const requestId = result.workshopContinuation.requestId;
    assert.equal(resume.requestId, requestId);
    const claimId = randomUUID();
    const claimed = await call('claim_workshop_continuation', { requestId, claimId });
    assert.ok(claimed.claimed);
    assert.equal((await call('claim_workshop_continuation', { requestId, claimId: randomUUID() })).claimed, false);
    assert.notEqual((await call(inspect, { ...scope, purpose: 'continue' })).status, 'claim');
    const grilling = await projectGrillingFixture(repo, workItemPath, result);
    await call('advance_workshop_project_review', { ...scope, decisionRef: result.decisionRef, ...grilling });
    assert.equal((await readWork(repo, workItemPath)).stageId, 'requirements-scope');
  }, { compact: true });
});

test('原卡确认后聊天修改内联构想，紧凑入口要求撤回并把新稿送回原卡等待再次确认', async (t) => {
  const scope = await project(t);
  await withChatMcp(scope.projectPath, async (call, enqueue) => {
    const { snapshot, card } = await concept(call, scope);
    const old = await call('call_workshop_inline_review', { editorId: snapshot.editorSession,
      name: 'submit_stage1_concept_review', arguments: { token: snapshot.token, decision: 'APPROVED' } });
    assert.equal(old.decision, 'APPROVED');
    const edit = await call(inspect, { ...scope, purpose: 'revise' });
    assert.equal(edit.status, 'revise');
    assert.equal(edit.intent, 'revise');
    assert.equal(edit.targetId, edit.reviews[0].targetId);
    assert.equal(edit.requestId, undefined);
    assert.equal((await call(inspect, scope)).reviews[0].decision, 'APPROVED');
    enqueue(accept());
    const reset = await call(request, { ...scope, targetId: edit.targetId, intent: edit.intent, feedback: '改成个人待办' });
    assert.equal(reset.status, 'reset');
    assert.equal(reset.resubmit.review, 'stage1_concept_review');
    assert.equal(reset.workshopContinuation, undefined);
    const withdrawn = await pending(call, scope);
    // 重置后保留的原稿和修订后实际展示的新稿是两个不同的审阅轮次。
    const conceptText = '管理自己的个人待办。';
    await call('refresh_app_workshop', { ...scope, review: reset.resubmit.review, conceptText });
    const notice = await call('read_workshop_refresh', { editorId: card.editorSession, revision: 0 });
    assert.ok(notice.focusReviewId);
    const updated = await pending(call, scope);
    assert.notEqual(updated.targetId, withdrawn.targetId);
    assert.equal((await call(request, { ...withdrawn, intent: 'approve' })).status, 'stale');
    assert.equal((await call(inspect, { ...scope, purpose: 'continue' })).status, 'pending');
    enqueue((form) => {
      assert.ok(form.message.includes(conceptText));
      return accept();
    });
    const approved = await call(request, { ...updated, intent: 'approve' });
    assert.equal(approved.decision, 'APPROVED');
    assert.notDeepEqual(approved.decisionRef, old.decisionRef);
  }, { compact: true });
});

test('并发卡片抢先退回后聊天确认不覆盖，草稿按窗口登记并在等待表单后再次检查', async (t) => {
  const scope = await project(t);
  await withChatMcp(scope.projectPath, async (call, enqueue) => {
    const { snapshot } = await concept(call, scope);
    const editorId = snapshot.editorSession;
    const target = await pending(call, scope);
    const input = { ...target, intent: 'approve' };
    /** 两个窗口共用同一审阅会话时，释放一份草稿不影响另一个窗口。 */
    const edit = (draftId, editing) => call('set_workshop_review_editing', { editorId, draftId, editing });
    await edit('one', true);
    await edit('two', true);
    await edit('one', false);
    assert.equal((await call(request, input)).status, 'editing');
    await edit('two', false);
    enqueue(async () => { await edit('three', true); return accept(); });
    assert.equal((await call(request, input)).status, 'editing');
    await edit('three', false);
    let saved;
    enqueue(async () => {
      saved = await call('call_workshop_inline_review', { editorId, name: 'submit_stage1_concept_review',
        arguments: { token: snapshot.token, decision: 'REJECTED', feedback: '先解决分组冲突' } });
      return accept();
    });
    const result = await call(request, input);
    assert.equal(result.status, 'conflict');
    assert.equal(result.review.decisionSource, 'panel');
    assert.equal(result.review.decision, 'REJECTED');
    assert.equal(result.review.feedback, '先解决分组冲突');
    assert.equal(result.workshopContinuation.requestId, saved.workshopContinuation.requestId);
    assert.equal((await call('read_workshop_history', scope)).records.length, 1);
  });
});

test('判断重复意见时使用本人表单内容，不能把不同的初值误报为冲突', async (t) => {
  const scope = await project(t);
  await withChatMcp(scope.projectPath, async (call, enqueue) => {
    const { snapshot } = await concept(call, scope);
    const target = await pending(call, scope);
    const feedback = '按家庭成员分组';
    enqueue(async () => {
      await call('call_workshop_inline_review', { editorId: snapshot.editorSession, name: 'submit_stage1_concept_review',
        arguments: { token: snapshot.token, decision: 'REJECTED', feedback } });
      return accept({ feedback });
    });
    const result = await call(request, { ...target, intent: 'revise', feedback: '原建议按日期分组' });
    assert.equal(result.status, 'already-decided');
    assert.equal(result.review.feedback, feedback);
    assert.equal(result.review.decisionSource, 'panel');
    assert.equal((await call('read_workshop_history', scope)).records.length, 1);
  });
});

test('工作项持续占用时只读回查，不解锁、不弹表、不重提', async (t) => {
  const scope = await project(t);
  await withChatMcp(scope.projectPath, async (call) => {
    await concept(call, scope);
    const target = await pending(call, scope);
    const history = await call('read_workshop_history', scope);
    await withWorkLock(scope.projectPath, scope.workItemPath, async () => {
      const result = await call(request, { ...target, intent: 'approve' });
      assert.equal(result.status, 'busy');
      assert.equal(result.recorded, false);
    });
    assert.deepEqual(await pending(call, scope), target);
    assert.deepEqual(await call('read_workshop_history', scope), history);
  });
});

for (const revise of [true, false]) {
  test('独立进程同时' + (revise ? '提交相反意见' : '批准') + '只保存一份决定和一条续作', async (t) => {
    const scope = await project(t);
    await withChatMcp(scope.projectPath, async (first, enqueueFirst) => {
      await concept(first, scope);
      const target = await pending(first, scope);
      await withChatMcp(scope.projectPath, async (second, enqueueSecond) => {
        assert.deepEqual(await pending(second, scope), target);
        let other;
        // 先让两边都读到待审版本，再同时答复。等待另一端到达表单，不依赖固定延时决定谁先写入。
        enqueueFirst(async () => {
          let ready;
          const opened = new Promise((resolve) => { ready = resolve; });
          enqueueSecond(() => {
            ready();
            return accept(revise ? { feedback: '补充默认分组' } : {});
          });
          other = second(request, { ...target, intent: revise ? 'revise' : 'approve' });
          await Promise.race([opened, other]);
          return accept();
        });
        const one = await first(request, { ...target, intent: 'approve' });
        const two = await other;
        const [winner, follower] = one.recorded ? [one, two] : [two, one];
        assert.equal(winner.status, 'recorded');
        assert.equal(follower.recorded, false);
        assert.equal(follower.status, revise ? 'conflict' : 'already-decided');
        assert.equal(follower.decision, winner.decision);
        assert.equal(follower.workshopContinuation.requestId, winner.workshopContinuation.requestId);
        assert.equal((await second('read_workshop_history', scope)).records.length, 1);
        const claims = await Promise.all([first, second].map((call) => call('claim_workshop_continuation', {
          requestId: winner.workshopContinuation.requestId, claimId: randomUUID(),
        })));
        assert.equal(claims.filter((entry) => entry.claimed).length, 1);
      }, { compact: true });
    }, { compact: true });
  });
}

test('同路径编辑保留待审轮次，按用户修改后的意见退回', async (t) => {
  const scope = await project(t);
  const { projectPath: repo } = scope;
  await withChatMcp(repo, async (call, enqueue) => {
    const conceptPath = await put(repo, 'concept.md', '独立完成待办。');
    await concept(call, scope, { conceptPath });
    const old = await pending(call, scope);
    await put(repo, conceptPath, '共同完成待办。');
    const next = await pending(call, scope);
    assert.equal(next.targetId, old.targetId);
    enqueue((form) => {
      assert.equal(form.requestedSchema.properties.feedback.default, '提示词里的意见');
      return accept({ feedback: '补充共同完成的冲突处理' });
    });
    const edited = await call(request, { ...next, intent: 'revise', feedback: '提示词里的意见' });
    assert.equal(edited.decision, 'REJECTED');
    assert.equal(edited.feedback, '补充共同完成的冲突处理');
    assert.equal(edited.approval, undefined);
    const task = await call('claim_workshop_continuation', { requestId: edited.workshopContinuation.requestId, claimId: randomUUID() });
    assert.equal(task.intent, 'revise');
    const record = await readWork(repo, edited.decisionRef.path);
    assert.equal(record.userText, edited.feedback);
    assert.equal(record.decisionSource, 'chat');
  });
});

test('同目录多项目必须显式定位，表单选择覆盖提议，撤回预览后旧签名与续作不能复用', async (t) => {
  const sibling = await project(t);
  const { projectPath: repo } = sibling;
  const { metadata } = await initializeWork({ repo, args: {
    id: 'scope', type: 'PROJECT', stack: 'flutter', stage: 'requirements-scope', 'project-id': 'scope', objective: '确定本版范围' } });
  const scope = { projectPath: repo, workItemPath: metadata.workItemPath };
  await withChatMcp(repo, async (call, enqueue) => {
    await concept(call, sibling);
    const review = { review: 'stage2_review', kind: 'monetization', briefText: '明确本版范围。' };
    const card = await call('show_app_workshop', { ...scope, ...review });
    const ambiguous = await call(inspect, { projectPath: repo });
    assert.equal(ambiguous.status, 'choose-work-item');
    assert.equal(ambiguous.workItems.length, 2);
    const target = await pending(call, scope, 'monetization');
    assert.equal((await call(request, { ...target, ...sibling, intent: 'approve' })).status, 'stale');
    await call(request, { ...target, intent: 'approve', selectionDetails: { allowLanguageSwitch: 'false' } }, /初值无效/);
    enqueue(accept({ selectedId: 'none', languages: 'zh-CN, en, es', defaultLanguage: 'es', allowLanguageSwitch: true }));
    const chosen = await call(request, { ...target, intent: 'approve', selectedId: 'ads',
      selectionDetails: { languages: ['zh-CN'], defaultLanguage: 'zh-CN', allowLanguageSwitch: false } });
    assert.equal(chosen.selectedId, 'none');
    assert.deepEqual(chosen.approval.selectionDetails,
      { languages: ['zh-CN', 'en', 'es'], defaultLanguage: 'es', allowLanguageSwitch: true });
    const [approved] = (await call(inspect, scope)).reviews;
    assert.notEqual(approved.targetId, target.targetId);
    assert.equal(approved.canUndo, true);
    const reset = { ...scope, targetId: approved.targetId, intent: 'revise', feedback: '改成付费下载' };
    enqueue({ action: 'cancel' });
    assert.equal((await call(request, reset)).status, 'cancelled');
    assert.equal((await call(inspect, scope)).reviews[0].decision, 'APPROVED');
    enqueue((form) => {
      assert.match(form.message, /失效审阅.*盈利模式/);
      assert.match(form.message, /改成付费下载/);
      return accept();
    });
    const changed = await call(request, reset);
    assert.equal(changed.reset, true);
    assert.deepEqual(changed.removed, []);
    assert.equal((await call(request, reset)).status, 'stale');
    assert.equal((await readWork(repo, chosen.decisionRef.path)).decision, 'APPROVED');
    await call('claim_workshop_continuation', { requestId: chosen.workshopContinuation.requestId, claimId: randomUUID() }, /失效|确认/);
    const recordId = card.reviewEntries.find((entry) => entry.id === card.focusReviewId).historyId;
    const { record } = await call('read_workshop_history', { ...scope, recordId });
    assert.equal(record.status, 'RESET');
    assert.deepEqual(record.content.selectionDetails, chosen.approval.selectionDetails);
    assert.deepEqual(record.events.find(event => event.status === 'APPROVED').changes, chosen.approval.selectionDetails);
    assert.equal(record.events.at(-1).decisionSource, 'chat');
    assert.equal(record.events.at(-1).feedback, reset.feedback);
    assert.equal((await call(inspect, sibling)).reviews[0].decision, 'PENDING');
  }, { capabilities: { elicitation: {} } });
});

test('V1 同名批次以不同目标独立签署，模块决定可由原工具和重连的聊天读取', async (t) => {
  const { repo, workPath, manifestPath, call: panel, save } = await setup(t);
  const scope = { projectPath: repo, workItemPath: workPath };
  const first = await panel('show_stage5_review');
  const other = await save({ reviewId: 'another' }, 'approval/another.json');
  await panel('show_stage5_review', { workItemPath: workPath, manifestPath: other });
  let requestId;
  await withChatMcp(repo, async (call, enqueue) => {
    const state = await call(inspect, scope);
    assert.equal(state.status, 'choose-review');
    assert.equal(state.reviews.length, 2);
    const target = state.reviews.find((row) => row.batchId === 'module');
    enqueue(accept());
    const result = await call(request, { ...scope, targetId: target.targetId, intent: 'approve' });
    assert.equal(result.status, 'recorded', JSON.stringify(result));
    assert.equal(result.decisionSource, 'chat');
    const approved = panel('read_stage5_review', { workItemPath: workPath, manifestPath });
    assert.equal(approved.reviewVersion, first.reviewVersion);
    assert.deepEqual(approved.decisionRef, result.decisionRef);
    requestId = result.workshopContinuation.requestId;
    assert.equal(panel('read_stage5_review', { workItemPath: workPath, manifestPath: other }).decision, 'PENDING');
  });
  await withChatMcp(repo, async (call, enqueue) => {
    const state = await call(inspect, { ...scope, purpose: 'revise' });
    assert.equal(state.status, 'choose-review');
    assert.equal(state.targetId, undefined);
    const approved = state.reviews.find((row) => row.decision === 'APPROVED');
    assert.equal(approved.workshopContinuation.requestId, requestId);
    assert.equal(approved.revisionIntent, 'revise');
    const sibling = state.reviews.find((row) => row.pending);
    assert.equal(sibling.batchId, 'another');
    enqueue(accept());
    const reset = await call(request, { ...scope, targetId: approved.targetId, intent: approved.revisionIntent, feedback: '补充协作规则' });
    assert.equal(reset.resubmit.batchId, 'module');
    assert.equal(reset.resubmit.review, 'stage5_review');
    await save({ title: '模块方案与协作规则' });
    await call('show_app_workshop', { ...scope, review: reset.resubmit.review, manifestPath });
    const next = await call(inspect, scope);
    const revised = next.reviews.find((row) => row.batchId === 'module');
    assert.equal(revised.pending, true);
    assert.equal(next.reviews.find((row) => row.batchId === 'another').targetId, sibling.targetId);
    assert.equal((await call(request, { ...scope, targetId: approved.targetId, intent: 'approve' })).status, 'stale');
    enqueue(accept());
    const signed = await call(request, { ...scope, targetId: revised.targetId, intent: 'approve' });
    assert.equal(signed.decision, 'APPROVED');
    assert.notEqual(signed.workshopContinuation.requestId, requestId);
  });
});

test('V2 媒体原件不能在聊天代签，纯文字返修不改变决定或生成交接，重连可识别同一意见', async (t) => {
  const { repo, workPath, call: panel, save } = await setup(t, { stage: 'V2' });
  const scope = { projectPath: repo, workItemPath: workPath };
  await save({ stage: 'V2', kind: 'asset-review' });
  await panel('show_production_asset_review');
  const feedback = '请把纹理明暗分区改得更清楚';
  await withChatMcp(repo, async (call, enqueue) => {
    const target = await pending(call, scope, 'asset-review');
    assert.equal((await call(request, { ...target, intent: 'approve' })).status, 'card-required');
    assert.equal((await call(request, { ...target, intent: 'approve', delegated: true })).status, 'card-required');
    enqueue(accept({ feedback }));
    const result = await call(request, { ...target, intent: 'revise', feedback });
    assert.equal(result.feedbackOnly, true);
    assert.equal(result.recorded, false);
    assert.equal(result.decision, 'PENDING');
    assert.equal(result.decisionRef, undefined);
    assert.equal(result.workshopContinuation, undefined);
    assert.equal(result.handoffText, undefined);
    assert.equal(panel('read_stage5_review').decision, 'PENDING');
  });
  await withChatMcp(repo, async (call) => {
    const state = await call(inspect, { ...scope, purpose: 'continue' });
    assert.equal(state.status, 'feedback');
    const [row] = state.reviews;
    assert.deepEqual(row.pendingFeedback, { feedback, decisionSource: 'chat' });
    const repeated = await call(request, { ...scope, targetId: row.targetId, intent: 'revise', feedback });
    assert.equal(repeated.status, 'already-feedback');
    // 项目历史还包含基础工程和 V1 方案，只核对当前资产卡的反馈没有重复归档。
    const history = await call('read_workshop_history', { ...scope, visualStage: 'V2' });
    assert.deepEqual(history.records.map(record => record.kind), ['asset-review']);
  });
});

test('表单等待期间卡内保存了逐项意见时保留草稿，清除前无法从聊天批准或代交', async (t) => {
  const { repo, workPath, manifestPath, call: panel } = await setup(t);
  const scope = { projectPath: repo, workItemPath: workPath };
  await withChatMcp(repo, async (call, enqueue) => {
    const card = await call('show_app_workshop', { ...scope, review: 'stage5_review', manifestPath });
    const { snapshot } = await call('open_workshop_inline_review', { editorId: card.editorSession,
      workItemPath: workPath, reviewId: card.focusReviewId });
    const target = await pending(call, scope, 'module-plan');
    const input = { ...target, intent: 'approve' };
    /** 保存动作复用原卡真实绑定，不通过聊天接口注入草稿。 */
    const save = (operation) => call('call_workshop_inline_review', { editorId: snapshot.editorSession,
      name: 'save_workshop_review_tab', arguments: { operation, token: snapshot.token, id: snapshot.items[0].id,
        ...(operation === 'edit' && { description: '补齐异常情况' }) } });
    enqueue(async () => {
      const saved = await save('edit');
      assert.equal(saved.edits[0].description, '补齐异常情况');
      return accept();
    });
    assert.equal((await call(request, input)).status, 'editing');
    const blocked = await call(request, { ...target, intent: 'revise', feedback: '不同的意见' });
    assert.equal(blocked.status, 'editing');
    assert.ok(!JSON.stringify(blocked).includes('补齐异常情况'));
    assert.equal(panel('read_stage5_review').decision, 'PENDING');
    assert.deepEqual((await save('clear')).edits, []);
    enqueue(accept());
    assert.equal((await call(request, input)).decision, 'APPROVED');
  });
});
