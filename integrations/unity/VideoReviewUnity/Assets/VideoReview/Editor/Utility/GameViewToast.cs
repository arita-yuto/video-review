using System.Linq;
using UnityEditor;
using UnityEngine;
using UnityEngine.UIElements;

namespace VideoReview.Editor.Utility
{
    // Drawn by the editor over the Game view, so the game and its build know nothing of it.
    public static class GameViewToast
    {
        private const string LayerName = "game-view-toast-layer";
        private const long VisibleMilliseconds = 4000;

        private static IVisualElementScheduledItem _hideTimer;

        public static void Show(string text)
        {
            var root = GameView()?.rootVisualElement;

            if (root == null)
            {
                return;
            }

            var toast = root.Q(LayerName)?.Q<Label>() ?? AddToast(root);
            toast.text = text;
            toast.RemoveFromClassList("game-view-toast--hidden");

            _hideTimer?.Pause();
            _hideTimer = toast.schedule.Execute(() => toast.AddToClassList("game-view-toast--hidden"));
            _hideTimer.ExecuteLater(VisibleMilliseconds);
        }

        public static void Hide()
        {
            _hideTimer?.Pause();
            GameView()?.rootVisualElement.Q(LayerName)?.RemoveFromHierarchy();
        }

        private static Label AddToast(VisualElement root)
        {
            var layer = new VisualElement { name = LayerName, pickingMode = PickingMode.Ignore };
            layer.styleSheets.Add(LoadStyleSheet());
            layer.AddToClassList("game-view-toast-layer");

            var toast = new Label { pickingMode = PickingMode.Ignore };
            toast.AddToClassList("game-view-toast");
            layer.Add(toast);
            root.Add(layer);

            return toast;
        }

        // Found by name, so the folder can be moved.
        private static StyleSheet LoadStyleSheet()
        {
            var guid = AssetDatabase.FindAssets($"{nameof(GameViewToast)} t:StyleSheet").First();

            return AssetDatabase.LoadAssetAtPath<StyleSheet>(AssetDatabase.GUIDToAssetPath(guid));
        }

        // GameView is internal to the editor, so it is looked up by its type name.
        private static EditorWindow GameView()
        {
            var gameViewType = typeof(EditorWindow).Assembly.GetType("UnityEditor.GameView");

            return Resources.FindObjectsOfTypeAll(gameViewType).FirstOrDefault() as EditorWindow;
        }
    }
}
