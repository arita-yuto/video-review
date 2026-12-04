package commands

import (
	"flag"
	"fmt"
	"os"
	. "videoreview-maintenance/internal/lib"
)

func RunGetVideosRev(cmd string, args []string) {
	fs := flag.NewFlagSet(cmd, flag.ExitOnError)
	videoId := fs.String("video_id", "", "video id")
	fs.Parse(args)

	if *videoId == "" {
		fmt.Fprintln(os.Stderr, "videoId is required")
		fs.Usage()
		os.Exit(1)
	}

	Fetch(FetchOptions{
		Method: GET,
		Path:   fmt.Sprintf("/api/v1/videos/%s/revisions", *videoId),
	})
}
