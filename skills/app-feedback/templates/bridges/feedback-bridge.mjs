/** 将已验证的 JSON 复制为独立快照，避免消费者修改调参记录。 */
function copy(value) {
  return JSON.parse(JSON.stringify(value));
}

/** 开发期反馈预设桥，由调用方负责加载已校验的本地 JSON。 */
export class FeedbackBridge {
  #profiles;
  #active = 'A';
  #effects = new Set();
  #consume;
  #destroyed = false;

  /** 接收 A、B 的 JSON 原文及消费函数，消费函数返回取消当前效果的函数。 */
  constructor(jsonA, jsonB, consume) {
    if (typeof consume !== 'function') throw new TypeError('缺少反馈消费者');
    this.#profiles = { A: JSON.parse(jsonA), B: JSON.parse(jsonB) };
    if (typeof this.#profiles.A?.event !== 'string' || !this.#profiles.A.event.trim()
      || this.#profiles.A.event !== this.#profiles.B?.event) throw new Error('A/B 预设的事件必须一致');
    this.#consume = consume;
  }

  /** 确保销毁后不能继续触发或切换。 */
  #assertLive() {
    if (this.#destroyed) throw new Error('反馈桥已销毁');
  }

  /** 所有清理都要执行，单个效果抛错不能使其他效果泄漏。 */
  #stopEffects() {
    const effects = [...this.#effects];
    this.#effects.clear();
    const errors = [];
    for (const cancel of effects) {
      try { cancel(); } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, '反馈清理失败');
  }

  /** 选择下一次触发使用的配置，切换时先清理当前临时效果。 */
  select(slot) {
    this.#assertLive();
    if (slot !== 'A' && slot !== 'B') throw new RangeError('预设必须为 A 或 B');
    this.#stopEffects();
    this.#active = slot;
  }

  /** 返回快照供 UI 显示，修改返回值不会影响下次触发。 */
  current() {
    this.#assertLive();
    return copy(this.#profiles[this.#active]);
  }

  /** 同一输入可在 A、B 下分别重放，返回当前效果的幂等取消函数。 */
  fire(input) {
    this.#assertLive();
    const cleanup = this.#consume(this.current(), input);
    if (typeof cleanup !== 'function') throw new TypeError('反馈消费者必须返回清理函数');
    let live = true;
    const cancel = () => {
      if (!live) return;
      live = false;
      this.#effects.delete(cancel);
      cleanup();
    };
    this.#effects.add(cancel);
    return cancel;
  }

  /** 回到本次会话的 A 基线，停掉尚未完成的效果。 */
  rollback() {
    this.select('A');
  }

  /** 结束会话并清理所有效果，重复销毁安全。 */
  destroy() {
    if (this.#destroyed) return;
    this.#destroyed = true;
    this.#stopEffects();
    this.#consume = null;
  }
}
