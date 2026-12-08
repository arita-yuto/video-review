---
title: "VCS"
sidebar:
  order: 4
---
With a repository connected, the Changes tab of a video's side panel shows the commits and pull requests (merge requests on GitLab) tied to that revision.
With the AI features on, it shows a summary of them too ([AI Features Guide](/video-review/features/ai/)).

<img src="/video-review/images/admin/integrations/vcs/vcs-section.webp" />

## 1. Connect and save

### GitHub

| Field | Meaning |
|---|---|
| Owner | The repository's owner (an organization or a user) |
| Repository | The repository name |
| Token | A personal access token that can read the repository |
| Branch | The branch whose commits and merges are followed (e.g. `main`) |

### GitLab

| Field | Meaning |
|---|---|
| URL | The GitLab server, e.g. `https://gitlab.com` or your own GitLab's URL |
| Project | The project's path (`group/project`) or its numeric ID |
| Token | A personal access token with the scope `read_api` |
| Branch | The branch whose commits and merges are followed (e.g. `main`) |

1. Pick the Provider and fill in the fields.
2. Press Test & save.

Only settings that reach the repository are saved, and that Provider becomes the one in use, marked `●`.
To switch to another VCS, press `Use this provider`.

Note: once the token is saved, the Token (on GitLab, the URL too) cannot be changed; press Reset to drop it and enter it again.

---

## 2. Set vcs_watch_paths on a video

Pass the paths a video relates to, either when uploading it or on the video afterwards ([maintenance CLI guide](/video-review/features/maintenance-cli/)).

```bash
# When uploading
go run . upload-video \
  --title "title" \
  --folder_key "folder_key" \
  --scene_path "scene_path" \
  --video_path "/path/to/video.mp4" \
  --vcs_watch_paths "/path/to/file1,/path/to/file2"
```

```bash
# After uploading, on the video itself
go run . patch-video \
  --video_id "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" \
  --vcs_watch_paths "/path/to/file1,/path/to/file2"
```

## 3. Check the Changes tab

The Changes tab shows the commits and pull requests that touched those paths between the previous revision and the upload date.

<img src="/video-review/images/admin/integrations/vcs/changes-tab.webp" width="320" />
