using System;
using DG.Tweening;
using UnityEngine;

/// <summary>开发期缩放反馈示例。挂到只由该效果控制缩放的表现节点。</summary>
public sealed class DOTweenScaleFeedback : MonoBehaviour {
    private FeedbackBridge<bool> bridge;
    private Tween pulse;
    private Action cancel;

    /// <summary>载入已校验的同事件预设，重新绑定前释放旧效果。</summary>
    public void Bind(string jsonA, string jsonB) {
        bridge?.Dispose();
        bridge = new FeedbackBridge<bool>(jsonA, jsonB, StartPulse);
    }

    /// <summary>切换预设并停止在途效果，选择 A 即回退。</summary>
    public void Select(string slot) => bridge.Select(slot);

    /// <summary>重复触发时从原始缩放重播，避免把未结束的倍率累乘到下一次。</summary>
    public void Play(bool unscaledTime, bool reduceMotion) {
        Stop();
        if (reduceMotion || !isActiveAndEnabled) return;
        cancel = bridge.Fire(unscaledTime);
        // 无动效的预设不会触发 DOTween 回调，也要从桥中注销。
        if (pulse == null) Stop();
    }

    /// <summary>应用瞬时倍率，再按预设衰减至原值。桥负责协调取消与预设切换。</summary>
    private Action StartPulse(FeedbackProfile profile, bool unscaledTime) {
        var settings = profile.@params;
        if (!profile.enabled.scale || settings.decayMs <= 0 || settings.scale == 1)
            return () => { };

        var ease = settings.easing switch {
            "linear" => Ease.Linear,
            "easeOut" => Ease.OutQuad,
            "easeInOut" => Ease.InOutQuad,
            _ => throw new ArgumentException("未支持的缓动曲线")
        };
        var original = transform.localScale;
        transform.localScale = original * settings.scale;
        var current = transform.DOScale(original, settings.decayMs / 1000f)
            .SetEase(ease).SetUpdate(unscaledTime).SetAutoKill(true);
        pulse = current;
        current.OnKill(() => {
            // 自然结束也要释放桥中的记录。旧实例的延迟回调不得取消新效果。
            if (pulse != current) return;
            pulse = null;
            Stop();
        });
        current.Play();
        return () => {
            cancel = null;
            // 先移交引用再中断，防止同步 OnKill 回调重复清理。
            var running = pulse;
            pulse = null;
            running?.Kill(false);
            if (this) transform.localScale = original;
        };
    }

    /// <summary>注销当前反馈，允许重复调用。</summary>
    public void Stop() {
        var release = cancel;
        cancel = null;
        release?.Invoke();
    }

    /// <summary>回池或隐藏前恢复原始缩放。</summary>
    private void OnDisable() => Stop();

    /// <summary>随节点释放开发期预设桥。</summary>
    private void OnDestroy() => bridge?.Dispose();
}
