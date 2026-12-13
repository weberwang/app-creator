using System;
using System.Linq;
using System.Reflection;
using UnityEditor;
using UnityEngine;

namespace Project.UnityWorkflow.Core
{
    /// <summary>帧图集导入、序列帧交接和角色检查共用的 Animancer Pro 绑定。</summary>
    public static class AnimancerPlayback
    {
        public const string ComponentName = "NamedAnimancerComponent";

        // 工具包也服务于没有动画的工程，按编辑器实际加载的类型解析，不强制引用商业程序集。
        private static readonly Type PlayerType = FindType("Animancer." + ComponentName);
        private static readonly Type BaseType = FindType("Animancer.AnimancerComponent");
        private static readonly Type StateType = FindType("Animancer.AnimancerState");
        private static readonly string OutputField = FindAnimatorField();

        /// <summary>检查实际提供动画状态的程序集。Pro 也可能带有空的 Lite 占位 DLL。</summary>
        public static bool IsAvailable => PlayerType != null && BaseType != null &&
            typeof(MonoBehaviour).IsAssignableFrom(BaseType) && BaseType.IsAssignableFrom(PlayerType) &&
            OutputField != null && StateType != null &&
            !StateType.Assembly.GetName().Name.StartsWith("Animancer.Lite", StringComparison.OrdinalIgnoreCase);

        /// <summary>重复安装引起同名类型歧义时，不按程序集加载顺序猜测。</summary>
        private static Type FindType(string name)
        {
            Type[] matches = AppDomain.CurrentDomain.GetAssemblies()
                .Select(assembly => assembly.GetType(name, false)).Where(type => type != null).Distinct().ToArray();
            return matches.Length == 1 ? matches[0] : null;
        }

        /// <summary>从插件声明的序列化字段定位输出，不猜测私有字段名或调用可能自动补绑的属性。</summary>
        private static string FindAnimatorField()
        {
            if (BaseType == null) return null;
            var fields = BaseType.GetFields(BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic)
                .Where(field => field.FieldType == typeof(Animator) &&
                    (field.IsPublic || field.IsDefined(typeof(SerializeField), false))).ToArray();
            return fields.Length == 1 ? fields[0].Name : null;
        }

        /// <summary>给新建的 Prefab 或验证夹具配置播放器，保留 Animator 作为唯一输出。</summary>
        public static Component Configure(Animator animator, AnimationClip[] clips, bool playAutomatically)
        {
            if (!IsAvailable)
                throw new InvalidOperationException("请先导入 Animancer Pro，排除 Lite 或重复安装并完成编译。");
            if (animator == null || animator.runtimeAnimatorController != null ||
                animator.GetComponent<Animation>() != null || animator.GetComponent(BaseType) != null)
                throw new InvalidOperationException("请提供未绑定其他播放驱动的 Animator。");
            if (clips == null || clips.Length == 0 || clips.Any(clip => clip == null || clip.legacy) ||
                clips.Select(clip => clip.name).Distinct().Count() != clips.Length)
                throw new InvalidOperationException("请提供名称唯一的非 Legacy 动画片段。");

            Component player = animator.gameObject.AddComponent(PlayerType);
            using (var data = new SerializedObject(player))
            {
                var output = data.FindProperty(OutputField);
                var animations = data.FindProperty("_Animations");
                var automatic = data.FindProperty("_PlayAutomatically");
                if (output == null || animations == null || !animations.isArray || automatic == null)
                    throw new InvalidOperationException("当前 Animancer Pro 版本的播放组件字段与导入器不匹配，请核对版本。");
                output.objectReferenceValue = animator;
                animations.arraySize = clips.Length;
                for (int i = 0; i < clips.Length; i++)
                    animations.GetArrayElementAtIndex(i).objectReferenceValue = clips[i];
                automatic.boolValue = playAutomatically;
                data.ApplyModifiedPropertiesWithoutUndo();
            }
            return player;
        }

        /// <summary>只读 Prefab 持久引用，不调用播放接口，也不从其他组件汇总片段。</summary>
        public static bool TryRead(GameObject root, out Animator animator, out AnimationClip[] clips, out string error,
            bool? expectedAutoPlay = null)
        {
            animator = null;
            clips = Array.Empty<AnimationClip>();
            error = "缺少可用的 Animancer Pro，请核实安装版本与编译结果。";
            if (!IsAvailable || root == null) return false;

            Component[] players = root.GetComponentsInChildren(BaseType, true);
            Animator[] outputs = root.GetComponentsInChildren<Animator>(true);
            error = "Prefab 必须有唯一的 NamedAnimancerComponent 和同节点 Animator，且不得配置其他播放驱动。";
            if (players.Length != 1 || !PlayerType.IsInstanceOfType(players[0]) || outputs.Length != 1 ||
                players[0].gameObject != outputs[0].gameObject || outputs[0].runtimeAnimatorController != null ||
                root.GetComponentInChildren<Animation>(true) != null) return false;

            using (var data = new SerializedObject(players[0]))
            {
                var output = data.FindProperty(OutputField);
                var animations = data.FindProperty("_Animations");
                error = "Animancer Pro 未绑定实际 Animator，或未登记动画片段。";
                if (output == null || output.objectReferenceValue != outputs[0] ||
                    animations == null || !animations.isArray || animations.arraySize == 0) return false;
                // 示例图集需启用即播，玩法角色由调用者决定何时触发，不能统一要求自动播放。
                if (expectedAutoPlay.HasValue)
                {
                    var automatic = data.FindProperty("_PlayAutomatically");
                    error = "Animancer Pro 的自动播放设置未按预期保存。";
                    if (automatic == null || automatic.boolValue != expectedAutoPlay.Value) return false;
                }

                var registered = new AnimationClip[animations.arraySize];
                for (int i = 0; i < registered.Length; i++)
                {
                    var clip = animations.GetArrayElementAtIndex(i).objectReferenceValue as AnimationClip;
                    if (clip == null || clip.legacy)
                    {
                        error = $"Animancer Pro 登记的第 {i + 1} 个片段缺失或为 Legacy 动画。";
                        return false;
                    }
                    registered[i] = clip;
                }
                animator = outputs[0];
                clips = registered;
                error = null;
                return true;
            }
        }
    }
}
