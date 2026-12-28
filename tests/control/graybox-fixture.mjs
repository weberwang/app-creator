import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
import { freezeGrayboxScope, grayboxScope } from '../../skills/app-workflow-control/scripts/runtime/graybox-scope.mjs';
import { frozenReview, put, putJson, readWork } from './controller-fixture.mjs';

/** 只供隔离工程模拟本批跳过申请，不能单凭材料放行。 */
export const grayboxSkip = { mode: 'skip', scope: '本批既有机制的代表路径', reason: '复用既有操作与碰撞参数',
  basis: '测试场景已覆盖原操作', unverified: '本版新布局与联动未实测', followUp: 'V3 在正式入口补验新布局、完整循环与联动', risks: '新布局未试玩，可能需要调整间距' };

/** 明确模拟用户勾选独立确认项，不替普通审阅题提供答案。 */
export const grayboxConsent = { choiceAnswers: [{ groupId: 'q1', optionIds: ['o1'] }] };

/** 用正常工程和独立证据目录模拟适配器。运行轨迹是测试数据，不作为实际项目体验结论。 */
export async function playableFixture(f, multi = false) {
  const { repo, workPath, manifest } = f;
  const work = await readWork(repo, workPath);
  const { workItemId, projectId, stack, evidenceRoot } = work;
  const plan = await readWork(repo, work.visual.modulePlanRef.path);
  const first = plan.entries.find(row => row.kind === 'function');
  const ids = [first.id, ...(multi ? ['exchange'] : [])];
  plan.grayboxScope = {
    loops: [ids], features: ids.map((id, index) => ({
      id, name: index ? '兑换' : '获取', system: index ? '库存' : '操作区', core: true,
      entry: '从正常入口进入', operation: index ? '确认消耗' : '确认获取', prerequisite: '已进入',
      trigger: '按下确认', input: '玩家输入', output: '计数更新', change: '数量变化', success: '结果可见',
      related: !index && multi ? ['exchange'] : [], failure: '条件不足', recovery: '返回再试',
    })), combinations: multi ? [{ id: 'use', functionIds: ids }] : [],
  };
  const modulePlanRef = work.visual.modulePlanRef = await frozenReview(repo, await putJson(repo, work.visual.modulePlanRef.path, plan));
  await putJson(repo, workPath, work);
  manifest.items[0].artifacts = [...manifest.items[0].artifacts.slice(0, -1), modulePlanRef];
  const scope = grayboxScope(repo, work);
  await freezeGrayboxScope(repo, work, scope);
  // 材料自带可操作入口。测试加载同一处理器并触发真实输入事件，独立验证恢复、消耗和下一轮。
  const handler = `
    const ids = ${JSON.stringify(ids)};
    let step = 0, amount = 0, blocked = false;
    /** 玩家可尝试无效操作、恢复、继续和结算。 */
    function input(key) {
      if (key === 'x' && step < ids.length) {
        blocked = true;
        state.textContent = '条件不足，请重试';
      } else if (blocked && key === 'r') {
        blocked = false;
        state.textContent = '已恢复 ' + amount;
      } else if (!blocked && key === ' ') {
        if (step < ids.length) {
          amount += step === 0 ? 1 : -1;
          state.textContent = ids[step++] + ' 库存 ' + amount;
        } else if (step++ === ids.length) state.textContent = '结果 ' + amount;
        else { step = amount = 0; state.textContent = '就绪'; }
      }
    }
    window.addEventListener('keydown', event => input(event.key));
  `;
  const entry = '<p>空格操作、结算或再来一轮，X 受阻，R 恢复</p><output id="state">就绪</output><script>' + handler + '</script>';
  const entryRef = await frozenReview(repo, await put(repo, 'src/index.html', entry));
  const sampleRef = await frozenReview(repo, await put(repo, evidenceRoot + '/sample.html', entry));
  const version = 'r1', { scopeSha256, targets } = scope;
  const identity = { version, scopeSha256, sampleSha256: sampleRef.sha256 };
  const events = [];
  const window = new EventTarget(), state = { textContent: '就绪' };
  runInNewContext(handler, { window, state });
  /** 轨迹中失败、恢复与重新操作是不同事件，保留前后状态。 */
  function add(functionId, kind, observations = []) {
    const from = state.textContent, key = kind === 'obstacle' ? 'x' : kind === 'recover' ? 'r' : ' ';
    window.dispatchEvent(Object.assign(new Event('keydown'), { key }));
    const to = state.textContent;
    assert.notEqual(to, from);
    if (kind === 'action') assert.equal(to, functionId + ' 库存 ' + (functionId === first.id ? 1 : 0));
    events.push({ functionId, kind, from, to, feedback: to, input: key.trim() || '空格', judgment: kind,
      observations: observations.map(id => ({ id, actual: to, status: 'PASS' })) });
  }
  for (const id of ids) {
    add(id, 'obstacle');
    add(id, 'recover', ['retry:' + id]);
    add(id, 'action', targets.filter(row => (row.functionId ?? first.id) === id && !row.id.startsWith('retry:')).map(row => row.id));
  }
  add(ids.at(-1), 'result');
  add(first.id, 'next');
  assert.equal(state.textContent, '就绪');
  const trace = { ...identity, environment: 'delivery', sessions: [{ sessionId: 'first', entry: 'normal', events }] };
  const automation = { ...identity, command: 'node --test', cases: [...new Set(targets.map(row => row.caseId))]
    .map(id => ({ id, status: 'PASS', output: '用例执行成功' })) };
  /** 只重签各次试验的真实输入，防止命中上一轮的清单。 */
  async function submit({ run = {}, log = trace, tests = automation, data = {} } = {}) {
    const logRef = await frozenReview(repo, await putJson(repo, evidenceRoot + '/trace.json', log));
    const automationRef = await frozenReview(repo, await putJson(repo, evidenceRoot + '/tests.json', tests));
    const runRef = await frozenReview(repo, await putJson(repo, evidenceRoot + '/run.json', {
      schemaVersion: '2.0', status: 'PASS', executionMode: 'runtime', workItemId, projectId, stack,
      modulePlanRef, sampleRef, entryRef, logRef, automationRef, scopeSha256, version,
      entry: '从正常入口进入', controls: '按空格操作，X 受阻，R 重试', ...run,
    }));
    await f.save({ graybox: { mode: 'play', scope: '本版全部功能与重试', reason: '验证操作', risks: '表现待完善',
      focus: ['反馈是否及时'], implementation: '角色使用色块', runRef, ...data } });
    return f.call('show_stage5_review');
  }
  return { scope, work, plan, trace, automation, sampleRef, entry, submit };
}
