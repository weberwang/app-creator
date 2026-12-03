using System;
using System.Threading;
using Cysharp.Threading.Tasks;

namespace AppCreator.UnitySdk
{
    /// <summary>统一 Unity SDK 的一次性回调与独立取消等待。</summary>
    internal static class UnitySdkAsync
    {
        /// <summary>取消当前调用方的等待，并在主线程交付结果或异常。</summary>
        internal static async UniTask WaitAsync(UniTask task, CancellationToken cancellationToken)
        {
            try
            {
                await task.AttachExternalCancellation(cancellationToken);
            }
            finally
            {
                await UniTask.SwitchToMainThread();
            }
        }

        /// <summary>取消当前调用方的有值等待，并在主线程交付结果或异常。</summary>
        internal static async UniTask<T> WaitAsync<T>(UniTask<T> task, CancellationToken cancellationToken)
        {
            try
            {
                return await task.AttachExternalCancellation(cancellationToken);
            }
            finally
            {
                await UniTask.SwitchToMainThread();
            }
        }

        /// <summary>等待无需解绑的一次性 SDK 回调，超时或取消后丢弃迟到结果。</summary>
        internal static async UniTask<T> FromCallbackAsync<T>(Action<Action<T>, Action<Exception>> start,
            TimeSpan timeout, CancellationToken cancellationToken = default)
        {
            if (start == null) throw new ArgumentNullException(nameof(start));
            if (timeout <= TimeSpan.Zero) throw new ArgumentOutOfRangeException(nameof(timeout));

            await UniTask.SwitchToMainThread();
            cancellationToken.ThrowIfCancellationRequested();
            var completion = new UniTaskCompletionSource<T>();
            using var stopTimer = new CancellationTokenSource();
            int completed = 0;

            // 回调可能同步重入或来自工作线程，先确定唯一终态再切回主线程发布。
            void Complete(Action publish)
            {
                if (Interlocked.CompareExchange(ref completed, 1, 0) != 0) return;
                PublishAsync(publish).Forget();
            }

            // 用独立计时器，回调结束后停止 PlayerLoop 等待。
            async UniTask WatchTimeoutAsync()
            {
                bool canceled = await UniTask.Delay(timeout, DelayType.Realtime, cancellationToken: stopTimer.Token)
                    .SuppressCancellationThrow();
                if (!canceled) Complete(() => completion.TrySetException(new TimeoutException("SDK 回调超时。")));
            }

            using var registration = cancellationToken.Register(() => Complete(() => completion.TrySetCanceled(cancellationToken)));
            try
            {
                if (Volatile.Read(ref completed) == 0)
                    WatchTimeoutAsync().Forget(error => Complete(() => completion.TrySetException(error)));
                // 缺少 PlayerLoop 阶段等同步计时错误也必须先于厂商发起生效。
                if (Volatile.Read(ref completed) == 0)
                {
                    try { start(value => Complete(() => completion.TrySetResult(value)), Fail); }
                    catch (Exception error) { Fail(error); }
                }
                return await completion.Task;
            }
            finally { stopTimer.Cancel(); }

            // 将厂商错误原样传播，防止空错误留下永不完成的等待。
            void Fail(Exception error) => Complete(() => completion.TrySetException(error ?? new InvalidOperationException("SDK 未提供失败原因。")));
        }

        /// <summary>在主线程发布结果，确保业务续体可以访问 Unity 对象。</summary>
        private static async UniTask PublishAsync(Action publish)
        {
            await UniTask.SwitchToMainThread();
            publish();
        }
    }
}
