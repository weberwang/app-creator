#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { validateBalanceConfig } from '../../scripts/balance-model.mjs';

/** 读取游戏实际使用的配置，兼容工作台导出的候选封套。 */
export async function loadGameConfig(path = fileURLToPath(new URL('./baseline.game.json', import.meta.url))) {
  const data = JSON.parse(await readFile(path, 'utf8'));
  const config = data.kind === 'game-balance-candidate' ? data.config : data;
  validateBalanceConfig(config);
  const { parameters, axis, scenarios } = config;
  if (!Number.isSafeInteger(parameters.initialGold) || parameters.initialGold < 0
    || !Number.isSafeInteger(parameters.upgradeCost) || parameters.upgradeCost < 0
    || !Number.isFinite(parameters.baseDps) || parameters.baseDps <= 0
    || !Number.isFinite(parameters.upgradeDps) || parameters.upgradeDps < 0
    || !scenarios.some(({ id }) => id === 'buy') || !scenarios.some(({ id }) => id === 'skip')
    || axis.points.some(({ inputs, values }) => ![0, 1].includes(inputs?.boss)
      || !Number.isSafeInteger(values?.reward) || values.reward < 0
      || !Number.isSafeInteger(values?.hp) || values.hp < 1)) {
    throw new Error('战斗演示配置缺少关卡、金币或升级所需数值');
  }
  return config;
}

/** 游戏读取配置的情景初始状态，跨关金币由游戏自身规则持有。 */
function initialState(config, scenarioId) {
  const scenario = config.scenarios.find(({ id }) => id === scenarioId);
  const { balanceAfter, upgraded } = scenario.initial;
  if (!Number.isSafeInteger(balanceAfter) || balanceAfter < 0 || ![0, 1].includes(upgraded)) {
    throw new Error('战斗演示情景初始状态无效');
  }
  return { index: 0, gold: config.parameters.initialGold + balanceAfter, upgraded: Boolean(upgraded) };
}

/** 进关前购买、战斗和结算由游戏执行，预览公式不参与游戏状态推进。 */
function advanceStage(config, state, buyUpgrade) {
  const point = config.axis.points[state.index];
  const { reward, hp } = point.values;
  const { upgradeCost, baseDps, upgradeDps } = config.parameters;
  const purchased = buyUpgrade && !state.upgraded && state.gold >= upgradeCost;
  const upgraded = state.upgraded || purchased;
  const spent = purchased ? upgradeCost : 0;
  const dps = baseDps + (upgraded ? upgradeDps : 0);
  const balanceAfter = state.gold - spent + reward;
  const killSeconds = point.inputs.boss ? hp / dps : null;
  return {
    state: { index: state.index + 1, gold: balanceAfter, upgraded },
    row: { id: point.id, stage: state.index + 1, balanceBefore: state.gold, spent, reward,
      balanceAfter, dps, killSeconds, upgraded },
  };
}

/** 按进关购买、战斗、奖励结算的顺序推进一局。 */
export function playScenario(config, buyUpgrade) {
  const scenarioId = buyUpgrade ? 'buy' : 'skip';
  const scenario = config.scenarios.find(({ id }) => id === scenarioId);
  if (![0, 1].includes(scenario.parameters.canBuy)) throw new Error('战斗演示情景购买设置无效');
  let state = initialState(config, scenarioId);
  const rows = [];
  while (state.index < config.axis.points.length) {
    const result = advanceStage(config, state, scenario.parameters.canBuy === 1);
    state = result.state;
    rows.push(result.row);
  }
  return { rows, state };
}

/** 终端演示允许每关选择是否尝试购买，然后按相同规则完成战斗。 */
async function playInteractive(config) {
  const input = createInterface({ input: stdin, output: stdout });
  let state = initialState(config, 'buy');
  console.log('数值战斗演示。每关选择购买升级或直接战斗，战斗时间按血量和每秒伤害计算。');
  try {
    while (state.index < config.axis.points.length) {
      const stage = config.axis.points[state.index];
      console.log(`\n第 ${state.index + 1} 关 ${stage.inputs.boss ? '首领' : '敌人'} · 血量 ${stage.values.hp} · 金币 ${state.gold}`);
      console.log(state.upgraded ? '升级已购买' : `升级价格 ${config.parameters.upgradeCost}，每秒伤害增加 ${config.parameters.upgradeDps}`);
      const answer = (await input.question('输入 1 购买后战斗，2 直接战斗，q 退出：')).trim();
      if (answer.toLowerCase() === 'q') break;
      if (answer !== '1' && answer !== '2') {
        console.log('请输入 1、2 或 q。');
        continue;
      }
      if (answer === '1' && !state.upgraded && state.gold < config.parameters.upgradeCost) {
        console.log('金币不足，不能购买升级。');
        continue;
      }
      const result = advanceStage(config, state, answer === '1');
      state = result.state;
      const row = result.row;
      console.log(`伤害 ${row.dps}/秒，击杀耗时 ${(stage.values.hp / row.dps).toFixed(2)} 秒，奖励 ${row.reward}，余额 ${row.balanceAfter}。`);
    }
    if (state.index === config.axis.points.length) console.log('所有关卡已完成。');
  } finally {
    input.close();
  }
}

/** 命令行参数只允许指定配置和内置情景，避免静默忽略拼写错误。 */
function parseArguments(args) {
  const options = {};
  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    if (!['--config', '--scenario'].includes(argument) || options[argument] !== undefined || !args[index + 1]) {
      throw new Error(`无效命令行参数：${argument}`);
    }
    options[argument] = args[++index];
  }
  if (options['--scenario'] && !['buy', 'skip'].includes(options['--scenario'])) {
    throw new Error('情景必须是 buy 或 skip');
  }
  return options;
}

/** 同一正式入口支持交互游玩和可重复的情景回放。 */
async function main() {
  const options = parseArguments(process.argv.slice(2));
  const config = await loadGameConfig(options['--config']);
  if (options['--scenario']) {
    console.log(JSON.stringify(playScenario(config, options['--scenario'] === 'buy')));
  } else {
    await playInteractive(config);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
