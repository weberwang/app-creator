import { createHash } from 'node:crypto';

/** 审阅代次与项目、工作项一起绑定，避免不同工程里的同名副本互相打开。 */
export function projectRoundId(project, workItemPath, generation) {
  return 'round:' + createHash('sha256').update(JSON.stringify([project, workItemPath, generation])).digest('hex');
}

/** 宿主按 URI 缓存整页资源。更新共享查看器等组件时同步换址，避免新快照配上旧页面。 */
export const WORKSHOP_UI_ROOT = 'ui://app-workshop/v5/';

/** 让工具描述、返回值与资源列表共同引用同一版界面。 */
export function workshopResourceUri(view) {
  return WORKSHOP_UI_ROOT + view;
}

/** 实体链接与界面注册共用资源标识，避免从业务模块反向载入整个工具表。 */
export const ENTITY_FILE_URI = workshopResourceUri('entity-file.html');
export const ENTITY_FILE_EXTENSION = '.appentity';
