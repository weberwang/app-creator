/** 同一宿主的所有页面和渠道句柄共用一次全屏展示。预加载不占位，不保存待播任务。 */
const active = new WeakSet<object>();

/** 同步尝试占用，重复或迟到的终态不能释放后来的一次展示。 */
export function claimFullscreen(host: object): (() => void) | undefined {
  if (active.has(host)) return undefined;
  active.add(host);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    active.delete(host);
  };
}

/** 微信和 Tap 的展示 Promise 成功时广告可能仍在播放，关闭事件才是正常终态。 */
interface FullscreenHandle {
  show(): Promise<unknown>;
  destroy(): void;
  onClose(listener: () => void): void;
  offClose(listener: () => void): void;
  onError(listener: () => void): void;
  offError(listener: () => void): void;
}

/** 仅装配工坊返回的句柄，不改厂商原对象，不影响加载和业务监听。 */
export function guardFullscreenHandle<T extends FullscreenHandle>(host: object, handle: T, assertReady: () => void): T {
  const show = handle.show.bind(handle);
  const destroy = handle.destroy.bind(handle);
  let current: (() => void) | undefined;
  /** 同步抛错、异步拒绝、关闭或销毁均只结束本次展示。 */
  handle.show = () => {
    // 已释放的句柄既不能申请占位，也不应向宿主注册或移除任何监听。
    assertReady();
    const release = claimFullscreen(host);
    if (!release) return Promise.reject(new Error('已有全屏广告，跳过本次展示'));
    /** 先核实监听身份，旧回调不能移除新监听。 */
    const finish = (): void => {
      if (current !== finish) return;
      current = undefined;
      release();
      // 渠道可能已释放，清理错误不能阻断其他监听或重写厂商结果。
      try { handle.offClose(finish); } catch {}
      try { handle.offError(finish); } catch {}
    };
    current = finish;
    try {
      handle.onClose(finish);
      if (current === finish) handle.onError(finish);
      if (current !== finish) return Promise.reject(new Error('广告已提前结束'));
      return show().catch((error: unknown) => { finish(); throw error; });
    } catch (error) {
      finish();
      throw error;
    }
  };
  /** 仅在实际销毁后释放，避免旧对象销毁时清掉其他展示。 */
  handle.destroy = () => {
    const finish = current;
    destroy();
    finish?.();
  };
  return handle;
}
