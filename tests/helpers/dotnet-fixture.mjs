import { join, resolve } from 'node:path';
import { cpSync } from 'node:fs';

/** 将 .NET 缓存留在临时工程内，并禁止首次运行把临时工具目录写入用户 PATH。 */
export function createDotnetFixtureEnv(root) {
  return {
    ...process.env,
    DOTNET_CLI_HOME: join(root, '.dotnet'),
    DOTNET_ADD_GLOBAL_TOOLS_TO_PATH: '0',
    DOTNET_CLI_TELEMETRY_OPTOUT: '1',
    DOTNET_SKIP_FIRST_TIME_EXPERIENCE: '1',
    NUGET_PACKAGES: join(root, '.nuget'),
  };
}

/** 临时测试工程共用生产适配器和离线替身，替身不验证 PlayerLoop。 */
export function copyUniTaskFixture(root) {
  cpSync(resolve('tests/fixtures/unity-sdk-async-dotnet/UniTaskStub.cs'), join(root, 'UniTaskStub.cs'));
  cpSync(resolve('skills/app-skill-runtime/unity/UnitySdkAsync.cs'), join(root, 'UnitySdkAsync.cs'));
}
