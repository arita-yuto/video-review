package commands

import (
	"flag"
	"fmt"
	"os"
	. "videoreview-maintenance/internal/lib"
)

func RunDeleteVideo(cmd string, args []string) {
	fs := flag.NewFlagSet(cmd, flag.ExitOnError)
	videoId := fs.String("video_id", "", "video id")
	fs.Parse(args)

	if *videoId == "" {
		fmt.Fprintln(os.Stderr, "videoId is required")
		fs.Usage()
		os.Exit(1)
	}

	Fetch(FetchOptions{
		Method: POST,
		Path:   "/api/v1/admin/maintenance/video/delete",
		Json: map[string]any{
			"videoId": *videoId,
			"deleted": "true",
		},
	})
}
