import { WorkflowError } from './io.mjs';

/** 归档保留工作项原始字节，路径与活动目录分离，避免自动扫描重新纳入。 */
const archiveRoot = '.workflow-control/deleted-work-items/';

/** 初始化查重与删除使用同一个按 ID 保留的归档位置。 */
export function archivedWorkPath(id) {
  return archiveRoot + id + '/work-item.json';
}

/** 显式传入自定义路径也不能把存档当成活动工作项继续写入。 */
export function assertActiveWorkPath(relativePath) {
  if (relativePath.toLowerCase().startsWith(archiveRoot)) throw new WorkflowError('已归档的工作项不能直接用于推进，请先恢复原记录');
}

// 记录真实加载位置，不把控制器内部路径添加到持久化工作项 Schema。
const sources = new WeakMap();
// 以本次加载的基线引用为键。重新加载或更换基线后须再次核验，工作项文件不保存选择副本。
const monetizationBySource = new WeakMap();
// 项目本身尚无 gameProjectRef，阶段 3 与后续生产都只读取本轮已核验的视角。
const cameraBySource = new WeakMap();
// 固定平面游戏可以免选镜头，仍须单独保留已签署的屏幕设置。
const displayBySource = new WeakMap();
// 只交接经过阶段 2 核验的微信方案，独立项目不会继承其他工作项的勾选。
const wechatBySource = new WeakMap();

/** 每次重验时先清除旧选择，避免上游失效后继续使用。 */
export function bindWechatOperations(work, plan) {
  const key = work.gameProjectRef ?? work;
  if (plan) wechatBySource.set(key, plan);
  else wechatBySource.delete(key);
}

/** 返回当前游戏的已签署方案，空选与尚未作决定分别处理。 */
export function getWechatOperations(work) {
  return wechatBySource.get(work?.gameProjectRef ?? work);
}

/** 重新校验前清空旧值，避免依据失效后仍把上次选择交给下游。 */
export function bindGameCameraSource(work, camera) {
  const source = work.gameProjectRef ?? work;
  if (camera) cameraBySource.set(source, camera);
  else cameraBySource.delete(source);
}

/** 只提供用户签署的镜头参数，固定平面豁免和独立增量都不推断视角。 */
export function getWorkGameCamera(work) {
  return cameraBySource.get(work?.gameProjectRef ?? work);
}

/** 与项目校验同生效和失效，避免把上轮横竖屏选择带入新方案。 */
export function bindGameDisplaySource(work, display) {
  const source = work.gameProjectRef ?? work;
  if (display) displayBySource.set(source, display);
  else displayBySource.delete(source);
}

/** 独立增量没有上游决定时不推断方向。 */
export function getWorkGameDisplay(work) {
  return displayBySource.get(work?.gameProjectRef ?? work);
}

/** 复用阶段校验中读取的盈利决定与界面语言，避免模块初始化和状态查询重复打开产品文档。 */
export function bindMonetizationSource(reference, selectedId, channels, languages) {
  monetizationBySource.set(reference, { selectedId, channels, languages });
}

/** 独立增量可能没有已登记的产品基线，应由策划核对原需求。 */
export function getWorkMonetization(work) {
  return monetizationBySource.get(work.gameProjectRef ?? work.productProjectRef)?.selectedId;
}

/** 渠道范围与签署模式共用同一次项目核验，禁止跨项目沿用形式、模拟或实接结论。 */
export function getWorkChannels(work) {
  return monetizationBySource.get(work.gameProjectRef ?? work.productProjectRef)?.channels;
}

/** 仅返回当前基线已核验的界面语言，独立增量和服务端项目不推断默认语种。 */
export function getWorkLanguages(work) {
  return monetizationBySource.get(work.gameProjectRef ?? work.productProjectRef)?.languages ?? [];
}

/** 绑定已加载工作项的项目相对路径，供保护控制文件及原始证据边界使用。 */
export function bindWorkSource(work, relativePath) {
  if (relativePath) assertActiveWorkPath(relativePath);
  if (work && typeof work === 'object') sources.set(work, relativePath);
  return work;
}

/** 返回同一对象已绑定的来源，未绑定的纯数据不会获得虚构路径。 */
export function getWorkSource(work) {
  return sources.get(work);
}
