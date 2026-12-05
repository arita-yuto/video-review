package commands

import (
	"flag"
	"fmt"
	"os"
	"strings"
	. "videoreview-maintenance/internal/lib"
)

func RunPatchVideo(cmd string, args []string) {
	fs := flag.NewFlagSet(cmd, flag.ExitOnError)
	videoId := fs.String("video_id", "", "video id")
	vcsWatchPaths := fs.String("vcs_watch_paths", "", "comma-separated list of file paths to watch for VCS changes")
	fs.Parse(args)

	if *videoId == "" {
		fmt.Fprintln(os.Stderr, "video_id is required")
		fs.Usage()
		os.Exit(1)
	}

	payload := map[string]any{}

	if *vcsWatchPaths != "" {
		paths := strings.Split(*vcsWatchPaths, ",")
		trimmed := make([]string, 0, len(paths))
		for _, p := range paths {
			if t := strings.TrimSpace(p); t != "" {
				trimmed = append(trimmed, t)
			}
		}
		payload["vcsWatchPaths"] = trimmed
	}

	if len(payload) == 0 {
		fmt.Fprintln(os.Stderr, "at least one field to update is required (e.g. --vcs_watch_paths)")
		fs.Usage()
		os.Exit(1)
	}

	Fetch(FetchOptions{
		Method: PATCH,
		Path:   fmt.Sprintf("/api/v1/videos/%s", *videoId),
		Json:   payload,
	})
}
