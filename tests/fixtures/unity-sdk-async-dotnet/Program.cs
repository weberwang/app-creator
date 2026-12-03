using System;
using System.Threading;
using System.Threading.Tasks;
using AppCreator.UnitySdk;

/// <summary>使用离线任务替身验证一次性回调的终态竞争。</summary>
internal static class Program
{
    /// <summary>检查测试断言。</summary>
    private static void Check(bool value, string message) { if (!value) throw new Exception(message); }

    /// <summary>观察异步异常。</summary>
    private static async Task ThrowsAsync<T>(Task task) where T : Exception
    {
        try { await task; } catch (T) { return; }
        throw new Exception("未收到预期异常 " + typeof(T).Name);
    }

    /// <summary>覆盖同步完成、重复调用、后台线程、超时与取消后的迟到结果。</summary>
    private static async Task Main()
    {
        var timeout = TimeSpan.FromMilliseconds(50);
        int synchronous = await UnitySdkAsync.FromCallbackAsync<int>((success, fail) =>
        {
            success(3);
            success(4);
            fail(new Exception("迟到失败"));
        }, timeout);
        Check(synchronous == 3, "同步重复回调只能交付首个结果");

        Action<int> delayed = null;
        var pending = UnitySdkAsync.FromCallbackAsync<int>((success, fail) => delayed = success, timeout).AsTask();
        await ThrowsAsync<TimeoutException>(pending);
        delayed(7);
        await ThrowsAsync<TimeoutException>(pending);

        using var cancel = new CancellationTokenSource();
        Action<int> afterCancel = null;
        var canceled = UnitySdkAsync.FromCallbackAsync<int>((success, fail) => afterCancel = success, TimeSpan.FromSeconds(3), cancel.Token).AsTask();
        cancel.Cancel();
        await ThrowsAsync<OperationCanceledException>(canceled);
        afterCancel(8);
        await ThrowsAsync<OperationCanceledException>(canceled);

        var background = UnitySdkAsync.FromCallbackAsync<int>((success, fail) => Task.Run(() => success(9)), TimeSpan.FromSeconds(3)).AsTask();
        Check(await background == 9, "后台回调应交付结果");
        Console.WriteLine("CALLBACK_PASS");
    }
}
