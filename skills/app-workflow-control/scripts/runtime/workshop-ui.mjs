/** 宿主以 URI 缓存界面。卡内审阅与旧版外部编辑器的工具合同不同，必须使用独立地址。 */
export const WORKSHOP_UI_ROOT = 'ui://app-workshop/v2/';

/** 让工具描述、返回值与资源列表共同引用同一版界面。 */
export function workshopResourceUri(view) {
  return WORKSHOP_UI_ROOT + view;
}

/** 实体链接与界面注册共用资源标识，避免从业务模块反向载入整个工具表。 */
export const ENTITY_FILE_URI = workshopResourceUri('entity-file.html');
export const ENTITY_FILE_EXTENSION = '.appentity';
