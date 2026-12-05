using System;
using System.Collections.Generic;
using System.Linq;
using UnityEditor;
using UnityEditor.UIElements;
using UnityEngine.UIElements;
using VideoReview.Editor.API;
using VideoReview.Editor.Review;

namespace VideoReview.Editor.CommentWindow
{
    public sealed class VideoList : VisualElement, IReviewListener
    {
        private sealed class Folder
        {
            public string Label = string.Empty;
            public string Path = string.Empty;
            public readonly List<Folder> Folders = new List<Folder>();
            public readonly List<VideoReviewVideo> Videos = new List<VideoReviewVideo>();
        }

        private const string OpenPathsPref = "VideoReview.Comments.OpenFolderPaths";

        public event Action<VideoReviewVideo> VideoSelected;

        private readonly ScrollView _tree = new ScrollView();
        private readonly HashSet<string> _openPaths;
        private readonly HashSet<string> _closedWhileFiltering = new HashSet<string>();
        private VideoReviewVideo[] _videos = Array.Empty<VideoReviewVideo>();
        private string _titleFilter = string.Empty;
        private string _selectedVideoId;
        private VisualElement _selectedItem;

        private bool Filtering => !string.IsNullOrEmpty(_titleFilter);

        public VideoList()
        {
            AddToClassList("video-list");

            var savedOpenPaths = EditorPrefs.GetString(OpenPathsPref, string.Empty);
            _openPaths = new HashSet<string>(savedOpenPaths.Split(new[] { '\n' }, StringSplitOptions.RemoveEmptyEntries));

            var search = new ToolbarSearchField();
            search.AddToClassList("video-list__search");
            search.RegisterValueChangedCallback(change =>
            {
                var wasFiltering = Filtering;
                _titleFilter = change.newValue ?? string.Empty;

                if (wasFiltering != Filtering)
                {
                    _closedWhileFiltering.Clear();
                }

                Rebuild();
            });

            Add(search);
            Add(_tree);
        }

        public void OnVideosLoaded(VideoReviewVideo[] videos)
        {
            _videos = videos;
            Rebuild();
            ScrollToSelectedItem();
        }

        public void OnVideoChanged(VideoReviewVideo video, IReadOnlyList<VideoReviewComment> comments)
        {
            // A click here, or the comments loading for the same video, leaves the list as it is.
            if (video.id == _selectedVideoId)
            {
                return;
            }

            _selectedVideoId = video.id;
            Rebuild();
            ScrollToSelectedItem();
        }

        public void OnActiveCommentsChanged(IReadOnlyList<VideoReviewComment> activeComments)
        {
        }

        private void ScrollToSelectedItem()
        {
            var item = _selectedItem;

            if (item == null)
            {
                return;
            }

            // After layout, so the item has a position to scroll to; skipped once another item is selected.
            schedule.Execute(() =>
            {
                if (item == _selectedItem)
                {
                    _tree.ScrollTo(item);
                }
            });
        }

        private void Rebuild()
        {
            _tree.Clear();
            _selectedItem = null;

            var matching = _videos
                .Where(video => (video.title ?? string.Empty).IndexOf(_titleFilter, StringComparison.OrdinalIgnoreCase) >= 0)
                .ToArray();

            var selectedVideo = matching.FirstOrDefault(video => video.id == _selectedVideoId);

            if (selectedVideo != null)
            {
                RevealFolders(selectedVideo.folderKey);
            }

            AddContents(_tree, Filtering ? BuildFlatFolders(matching) : BuildNestedFolders(matching));
        }

        private void AddContents(VisualElement parent, Folder folder)
        {
            foreach (var child in folder.Folders)
            {
                var foldout = CreateFoldout(child);
                AddContents(foldout, child);
                parent.Add(foldout);
            }

            foreach (var video in folder.Videos)
            {
                parent.Add(CreateItem(video));
            }
        }

        private Foldout CreateFoldout(Folder folder)
        {
            var open = Filtering ? !_closedWhileFiltering.Contains(folder.Path) : _openPaths.Contains(folder.Path);
            var foldout = new Foldout { text = folder.Label, value = open };
            foldout.AddToClassList("video-folder");

            foldout.RegisterValueChangedCallback(change =>
            {
                // A nested foldout's change bubbles up through its parents.
                if (change.target != foldout)
                {
                    return;
                }

                if (Filtering)
                {
                    AddOrRemove(_closedWhileFiltering, folder.Path, !change.newValue);
                }
                else
                {
                    AddOrRemove(_openPaths, folder.Path, change.newValue);
                    SaveOpenPaths();
                }
            });

            return foldout;
        }

        private VisualElement CreateItem(VideoReviewVideo video)
        {
            var item = new Label(video.title) { enableRichText = false };
            item.AddToClassList("video-item");

            if (video.id == _selectedVideoId)
            {
                SetSelectedItem(item);
            }

            item.RegisterCallback<ClickEvent>(_ =>
            {
                _selectedVideoId = video.id;
                SetSelectedItem(item);
                VideoSelected?.Invoke(video);
            });

            return item;
        }

        private void SetSelectedItem(VisualElement item)
        {
            _selectedItem?.RemoveFromClassList("video-item--selected");
            _selectedItem = item;
            item.AddToClassList("video-item--selected");
        }

        // Opens every folder on the way to a video, whichever of them are folded into one node.
        private void RevealFolders(string folderKey)
        {
            var path = string.Empty;
            var opened = false;

            foreach (var name in FolderNames(folderKey))
            {
                path = path.Length > 0 ? path + "/" + name : name;
                opened |= _openPaths.Add(path);
            }

            if (opened)
            {
                SaveOpenPaths();
            }
        }

        private void SaveOpenPaths()
        {
            EditorPrefs.SetString(OpenPathsPref, string.Join("\n", _openPaths));
        }

        private static void AddOrRemove(HashSet<string> paths, string path, bool add)
        {
            if (add)
            {
                paths.Add(path);
            }
            else
            {
                paths.Remove(path);
            }
        }

        private static string[] FolderNames(string folderKey)
        {
            return (folderKey ?? string.Empty).Split(new[] { '/' }, StringSplitOptions.RemoveEmptyEntries);
        }

        private static int CompareTitles(VideoReviewVideo a, VideoReviewVideo b)
        {
            return EditorUtility.NaturalCompare(a.title ?? string.Empty, b.title ?? string.Empty);
        }

        // The folders as a tree, opened one level at a time while browsing.
        private static Folder BuildNestedFolders(VideoReviewVideo[] videos)
        {
            var root = new Folder();

            foreach (var video in videos)
            {
                var folder = root;

                foreach (var name in FolderNames(video.folderKey))
                {
                    var child = folder.Folders.Find(candidate => candidate.Label == name);

                    if (child == null)
                    {
                        child = new Folder { Label = name, Path = folder.Path.Length > 0 ? folder.Path + "/" + name : name };
                        folder.Folders.Add(child);
                    }

                    folder = child;
                }

                folder.Videos.Add(video);
            }

            FinishFolder(root);

            return root;
        }

        private static void FinishFolder(Folder folder)
        {
            for (var index = 0; index < folder.Folders.Count; index++)
            {
                var child = CompactFolder(folder.Folders[index]);
                FinishFolder(child);
                folder.Folders[index] = child;
            }

            folder.Folders.Sort((a, b) => EditorUtility.NaturalCompare(a.Label, b.Label));
            folder.Videos.Sort(CompareTitles);
        }

        // Folders that each hold just one folder and no videos read as one node.
        private static Folder CompactFolder(Folder folder)
        {
            var label = folder.Label;

            while (folder.Folders.Count == 1 && folder.Videos.Count == 0)
            {
                folder = folder.Folders[0];
                label += " / " + folder.Label;
            }

            folder.Label = label;

            return folder;
        }

        // One flat section per folder that directly holds videos, for filter results.
        private static Folder BuildFlatFolders(VideoReviewVideo[] videos)
        {
            var root = new Folder();

            foreach (var group in videos.GroupBy(video => video.folderKey ?? string.Empty))
            {
                var folder = new Folder { Label = ShortenFolderPath(group.Key), Path = group.Key };
                folder.Videos.AddRange(group);
                folder.Videos.Sort(CompareTitles);
                root.Folders.Add(folder);
            }

            root.Folders.Sort((a, b) => ComparePaths(a.Path, b.Path));

            return root;
        }

        // Segment by segment, so "a/b" stays right after "a" instead of after "a-b".
        private static int ComparePaths(string a, string b)
        {
            var namesA = a.Split('/');
            var namesB = b.Split('/');

            for (var index = 0; index < Math.Min(namesA.Length, namesB.Length); index++)
            {
                var order = EditorUtility.NaturalCompare(namesA[index], namesB[index]);

                if (order != 0)
                {
                    return order;
                }
            }

            return namesA.Length - namesB.Length;
        }

        // Deep paths keep their first name and the last two before the leaf; the middle collapses to "…".
        private static string ShortenFolderPath(string folderKey)
        {
            var names = FolderNames(folderKey);

            if (names.Length == 0)
            {
                return "/";
            }

            if (names.Length > 4)
            {
                names = new[] { names[0], "…" }.Concat(names.Skip(names.Length - 3)).ToArray();
            }

            return string.Join(" / ", names);
        }
    }
}
