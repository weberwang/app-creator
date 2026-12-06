import { execFile } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { join } from 'node:path';

/** Orca 会话标识可来自环境变量或带前缀的复制地址。 */
export const ORCA_SESSION_ID_PATTERN = '^(?:orca_session_id:)?[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';

const SESSION_ID = new RegExp(ORCA_SESSION_ID_PATTERN);
const UNKNOWN_CODES = new Set(['runtime_timeout', 'runtime_unavailable', 'operation_unknown']);

/** 只选择本机 Orca 命令，回退到 PATH 中的安装。 */
function orcaCommand() {
  if (process.env.ORCA_CLI_COMMAND) return process.env.ORCA_CLI_COMMAND;
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    const installed = join(process.env.LOCALAPPDATA, 'Programs', 'orca', 'resources', 'bin', 'orca.exe');
    if (existsSync(installed)) return installed;
  }
  // Linux 的 Orca CLI 名称带后缀，避免调用同名的系统屏幕阅读器。
  return process.platform === 'linux' ? 'orca-ide' : 'orca';
}

/** 以参数数组运行本机 CLI，限制等待时间和输出并排除远程配对凭据。 */
function executeLocal(args) {
  const env = { ...process.env };
  delete env.ORCA_PAIRING_CODE;
  delete env.ORCA_ENVIRONMENT;
  delete env.ORCA_REMOTE_PAIRING;
  delete env.ORCA_AGENT_SESSION_SPAWN_TOKEN;
  return new Promise((resolve) => {
    execFile(orcaCommand(), args, {
      // Orca 的运行时连接最长等待 60 秒，留出回执序列化和进程退出时间。
      env, encoding: 'utf8', timeout: 70000, maxBuffer: 256 * 1024, windowsHide: true,
    }, (error, stdout, stderr) => {
      resolve({ code: error?.code ?? 0, stdout, stderr, spawnFailed: error?.code === 'ENOENT' });
    });
  });
}

/** 解析成功或失败时 CLI 提供的结构化结果，避免暴露原始命令输出。 */
function parseResponse(output) {
  for (const value of [output?.stdout, output?.stderr]) {
    if (typeof value !== 'string' || !value.trim()) continue;
    try {
      const response = JSON.parse(value);
      if (response && typeof response === 'object' && !Array.isArray(response)) return response;
    } catch {
      // Orca 的诊断信息可能写入另一条输出流，继续查找 JSON。
    }
  }
  return null;
}

/** 校验并统一会话标识，避免用项目路径推测目标聊天。 */
function normalizeSessionId(value) {
  if (typeof value !== 'string' || !SESSION_ID.test(value)) throw new Error('Orca 聊天会话标识无效');
  return value.replace(/^orca_session_id:/, '').toLowerCase();
}

/** 回传绑定与面板选择器都必须指向同一个真实本机目录。 */
function canonicalProject(path) {
  const full = realpathSync(path);
  return process.platform === 'win32' ? full.toLowerCase() : full;
}

/** 将审阅交接精确投递到绑定的本机 Orca 聊天。 */
export function createWorkshopOrcaHandoff({ execute = executeLocal } = {}) {
  if (typeof execute !== 'function') throw new TypeError('Orca 命令执行器无效');

  /** 先确认聊天存在，再固定目标，避免交接发往终端或其他会话。 */
  async function bind(sessionId) {
    const normalized = normalizeSessionId(sessionId);
    const address = `orca_session_id:${normalized}`;
    let output;
    try {
      output = await execute(['agent', 'show', '--id', address, '--environment', 'local', '--json']);
    } catch {
      throw new Error('无法连接本机 Orca 聊天');
    }
    const response = parseResponse(output);
    if (output?.code !== 0 || response?.ok !== true || response.result?.kind !== 'chat'
      || typeof response.result?.orcaSessionId !== 'string'
      || response.result.orcaSessionId.toLowerCase().replace(/^orca_session_id:/, '') !== normalized) {
      throw new Error('无法绑定指定的本机 Orca 聊天');
    }

    /** 只在 Orca 接受交接后返回成功，不确定时保留幂等重放状态。 */
    async function deliver(text, state) {
      if (typeof text !== 'string' || !text.trim() || !state || typeof state !== 'object' || Array.isArray(state)) {
        throw new Error('Orca 交接信息无效');
      }
      if (state.uncertain) throw new Error('审阅已保存，交接结果不确定，请检查原聊天后继续');
      const args = ['agent', 'send', '--id', address, '--text', text, '--environment', 'local', '--json'];
      if (state.retryRequestId) args.push('--retry-request', state.retryRequestId);
      let output;
      try {
        output = await execute(args);
      } catch {
        // 执行器异常可能发生在宿主接收后，禁止再次首发。
        state.uncertain = !state.retryRequestId;
        throw new Error('审阅已保存，交接结果暂不可确认，请检查原聊天');
      }
      const sent = parseResponse(output);
      const receipt = sent?.result?.receipt;
      if (output?.code === 0 && sent?.ok === true && sent.result?.status === 'accepted'
        && typeof receipt?.orcaSessionId === 'string' && receipt.orcaSessionId.toLowerCase() === normalized
        && typeof receipt.requestId === 'string' && receipt.requestId.trim()) {
        delete state.retryRequestId;
        delete state.uncertain;
        return;
      }
      const errorData = sent?.error?.data;
      if (sent?.ok === false && (errorData?.requestSent === false || errorData?.effectsApplied === false)) {
        throw new Error('审阅已保存，Orca 未能接收交接，请检查聊天后重试');
      }
      if (sent?.ok === false && UNKNOWN_CODES.has(sent.error?.code)) {
        const requestId = sent.error?.data?.orchestrationRequestId;
        if (typeof requestId === 'string' && requestId.trim() && !state.retryRequestId) state.retryRequestId = requestId;
        else if (!state.retryRequestId) state.uncertain = true;
        throw new Error(state.retryRequestId
          ? '审阅已保存，Orca 暂未确认接收，请重试交接'
          : '审阅已保存，交接结果不确定，请检查原聊天后继续');
      }
      if (sent?.ok === false || output?.spawnFailed) {
        throw new Error('审阅已保存，Orca 未能接收交接，请检查聊天后重试');
      }
      // 输出损坏或回执不匹配时，不能推断宿主是否已经接受消息。
      if (!state.retryRequestId) state.uncertain = true;
      throw new Error('审阅已保存，交接结果暂不可确认，请检查原聊天');
    }
    const places = Array.isArray(response.result.places) ? response.result.places : [];
    deliver.workspaceIds = [...new Set(places.filter((place) => place?.hostId === 'local')
      .map(({ worktreeId }) => worktreeId).filter((id) => typeof id === 'string' && id))].slice(0, 8);
    return deliver;
  }

  /** 打开已启用的本地工坊面板，发布后的审阅由面板按工作区读取。 */
  async function openPanel() {
    try {
      const output = await execute(['plugin', 'open', 'local.app-creator-workshop', '--panel', 'workshop', '--environment', 'local', '--json']);
      return output?.code === 0 && parseResponse(output)?.ok === true;
    } catch {
      return false;
    }
  }

  /** 聊天回执给出原始工作区 ID，面板 API 使用公开选择器，转换前核对实际路径。 */
  async function panelWorkspaces(workspaceIds, projectPath) {
    const project = canonicalProject(projectPath);
    const matched = new Set();
    for (const id of workspaceIds) {
      const folder = id.startsWith('folder:');
      const selector = folder ? id : `id:${id}`;
      try {
        const output = await execute(['worktree', 'show', '--worktree', selector, '--environment', 'local', '--json']);
        const reply = parseResponse(output);
        const workspace = reply?.result?.worktree;
        if (output?.code !== 0 || !reply?.ok || workspace?.id !== id || workspace.hostId !== 'local'
          || canonicalProject(workspace.path) !== project) continue;
        matched.add(!folder && typeof workspace.identity?.key === 'string' && workspace.identity.key
          ? `identity:${workspace.identity.key}` : id);
      } catch {
        // 工作区移除、查询失败或路径变化时，不能以当前焦点代替原聊天归属。
      }
    }
    return [...matched];
  }

  return { bind, openPanel, panelWorkspaces };
}
