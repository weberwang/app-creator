using System;
using System.Collections.Generic;
using UnityEngine;

/// <summary>调参预设中的通道参数，单位由交付合同指定。</summary>
[Serializable] public sealed class FeedbackParams {
    public float hitStopMs, shakePx, shakeHz, decayMs, scale, speed, lifeMs;
    public float volume, pitch, haptic, combo;
    public int particles;
    public string easing;
}

/// <summary>各个表现通道的启用状态。</summary>
[Serializable] public sealed class FeedbackEnabled {
    public bool hitStop, shake, scale, particles, audio, haptic;
}

/// <summary>与调参工具交换的预设快照。</summary>
[Serializable] public sealed class FeedbackProfile {
    public string name, @event;
    public int level;
    public FeedbackParams @params;
    public FeedbackEnabled enabled;
}

/// <summary>开发期预设桥，预设必须在外部完成校验。</summary>
public sealed class FeedbackBridge<TInput> : IDisposable {
    private readonly Dictionary<string, string> profiles;
    private readonly HashSet<Action> effects = new HashSet<Action>();
    private readonly Func<FeedbackProfile, TInput, Action> consume;
    private string active = "A";
    private bool disposed;

    /// <summary>接收两个 JSON 预设和返回清理函数的反馈消费者。</summary>
    public FeedbackBridge(string jsonA, string jsonB, Func<FeedbackProfile, TInput, Action> consume) {
        this.consume = consume ?? throw new ArgumentNullException(nameof(consume));
        var presetA = JsonUtility.FromJson<FeedbackProfile>(jsonA);
        var presetB = JsonUtility.FromJson<FeedbackProfile>(jsonB);
        if (presetA == null || presetB == null)
            throw new ArgumentException("无法读取预设 JSON");
        if (String.IsNullOrWhiteSpace(presetA.@event) || presetA.@event != presetB.@event)
            throw new ArgumentException("A/B 预设的事件必须一致");
        profiles = new Dictionary<string, string> { ["A"] = jsonA, ["B"] = jsonB };
    }

    /// <summary>读取独立副本，避免修改桥持有的预设。</summary>
    public FeedbackProfile Current() {
        AssertLive();
        return JsonUtility.FromJson<FeedbackProfile>(profiles[active]);
    }

    /// <summary>清理在途效果后选择用于后续触发的预设。</summary>
    public void Select(string slot) {
        AssertLive();
        if (!profiles.ContainsKey(slot)) throw new ArgumentException("预设必须为 A 或 B", nameof(slot));
        StopEffects();
        active = slot;
    }

    /// <summary>对实际输入触发一次反馈，返回可重复调用的取消函数。</summary>
    public Action Fire(TInput input) {
        AssertLive();
        Action cleanup = consume(Current(), input) ?? throw new InvalidOperationException("反馈消费者必须返回清理函数");
        bool live = true;
        Action cancel = null;
        cancel = () => {
            if (!live) return;
            live = false;
            effects.Remove(cancel);
            cleanup();
        };
        effects.Add(cancel);
        return cancel;
    }

    /// <summary>恢复本次会话开始时的 A 预设。</summary>
    public void Rollback() { Select("A"); }

    /// <summary>检查实例是否仍处于活动状态。</summary>
    private void AssertLive() { if (disposed) throw new ObjectDisposedException(nameof(FeedbackBridge<TInput>)); }

    /// <summary>逐个清理实例，即使某个清理失败也不跳过其他实例。</summary>
    private void StopEffects() {
        var pending = new List<Action>(effects);
        effects.Clear();
        var errors = new List<Exception>();
        foreach (var cancel in pending) {
            try { cancel(); } catch (Exception error) { errors.Add(error); }
        }
        if (errors.Count > 0) throw new AggregateException("反馈清理失败", errors);
    }

    /// <summary>停止全部效果并关闭桥，重复释放安全。</summary>
    public void Dispose() {
        if (disposed) return;
        disposed = true;
        StopEffects();
    }
}
