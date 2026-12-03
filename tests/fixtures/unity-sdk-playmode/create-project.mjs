import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unitySdkAsyncPackage } from '../../../skills/app-skill-runtime/unity-sdk-async.mjs';

/** 用本地锁定包组装临时工程，输出路径供 unity test --mode PlayMode 使用。 */
function createPlayModeProject(packageDirectory) {
  const packageInfo = JSON.parse(readFileSync(join(packageDirectory, 'package.json'), 'utf8'));
  if (packageInfo.name !== unitySdkAsyncPackage.id || packageInfo.version !== unitySdkAsyncPackage.source.split('#').at(-1)) {
    throw new Error('请提供规范锁定版本的 UniTask 本地包目录');
  }

  const repo = fileURLToPath(new URL('../../../', import.meta.url));
  const project = mkdtempSync(join(tmpdir(), 'app-creator-sdk-playmode-'));
  const assets = join(project, 'Assets', 'SdkTests');
  const packages = join(project, 'Packages');
  const settings = join(project, 'ProjectSettings');
  for (const directory of [assets, packages, settings]) mkdirSync(directory, { recursive: true });
  cpSync(packageDirectory, join(packages, packageInfo.name), { recursive: true });

  // 启用真实包和测试框架所用的 Unity 内建模块，避免依赖开发机上的已有工程。
  const modules = ['animation', 'assetbundle', 'audio', 'director', 'imgui', 'jsonserialize', 'particlesystem',
    'physics', 'physics2d', 'ui', 'uielements', 'unitywebrequest', 'unitywebrequestassetbundle',
    'unitywebrequestaudio', 'unitywebrequesttexture'];
  const dependencies = { 'com.unity.test-framework': '1.7.0' };
  for (const module of modules) dependencies[`com.unity.modules.${module}`] = '1.0.0';
  writeFileSync(join(packages, 'manifest.json'), JSON.stringify({ dependencies }, null, 2));
  writeFileSync(join(settings, 'ProjectVersion.txt'), 'm_EditorVersion: 6000.5.6f1\n');
  writeFileSync(join(assets, 'AppCreator.Sdk.PlayModeTests.asmdef'), JSON.stringify({
    name: 'AppCreator.Sdk.PlayModeTests', references: ['UniTask'], optionalUnityReferences: ['TestAssemblies'], autoReferenced: false,
  }));

  for (const relative of ['skills/app-domain-toolkit/assets/mobile-sdks/unity', 'skills/app-release/assets/channel-sdks/unity',
    'skills/app-skill-runtime/unity', 'tests/fixtures/unity-sdk-playmode']) {
    const directory = join(repo, relative);
    for (const name of readdirSync(directory).filter((file) => file.endsWith('.cs'))) copyFileSync(join(directory, name), join(assets, name));
  }

  // MAX 使用离线夹具的厂商替身。Unity 对象、UniTask 和 PlayerLoop 由真实 Editor 提供。
  const stubs = readFileSync(join(repo, 'tests/fixtures/mobile-sdk-unity/Stubs.cs'), 'utf8');
  const max = stubs.indexOf('#if APP_CREATOR_MAX_SDK');
  if (max === -1) throw new Error('缺少 MAX 厂商测试替身');
  writeFileSync(join(assets, 'MaxSdkStub.cs'), `using System;\n${stubs.slice(max)}`);
  writeFileSync(join(project, 'Assets', 'csc.rsp'), '-define:APP_CREATOR_MAX_SDK\n');
  return project;
}

const [packagePath] = process.argv.slice(2);
if (!packagePath) throw new Error('用法：node create-project.mjs <UniTask 本地包目录>');
console.log(createPlayModeProject(resolve(packagePath)));
