import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { planInstallation, SOURCE_ROOT } from '../../packages/installer/install-project-skills.mjs';

/** 同一用例的多次安装必须使用同一份源码，避免开发中的编辑被误判为目标项目冲突。 */
export function installerSource(t, stacks) {
  const parent = realpathSync(tmpdir());
  const root = mkdtempSync(join(parent, 'workshop-installer-source-'));
  t.after(() => {
    const actual = realpathSync(root);
    assert.equal(actual, root);
    assert.equal(dirname(actual), parent);
    assert.ok(basename(actual).startsWith('workshop-installer-source-'));
    rmSync(actual, { recursive: true, force: true });
  });
  // 按真实清单复制所需的栈和公共目录。CLI 从自身路径定位分发包，因此入口和清单也要放在同一临时根下。
  const { entries } = planInstallation({ projectRoot: root, stacks });
  const options = { recursive: true, force: false, errorOnExist: true };
  cpSync(join(SOURCE_ROOT, 'packages', 'installer'), join(root, 'packages', 'installer'), options);
  for (const entry of entries) cpSync(entry.source, join(root, 'skills', entry.name), options);
  return root;
}
