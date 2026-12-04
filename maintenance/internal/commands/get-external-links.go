package commands

import (
	"flag"
	"fmt"
	. "videoreview-maintenance/internal/lib"
)

func RunGetExternalLinks(cmd string, args []string) {
	fs := flag.NewFlagSet(cmd, flag.ExitOnError)
	commentId := fs.String("comment_id", "", "comment id")
	fs.Parse(args)

	if *commentId == "" {
		fmt.Println("comment_id is required")
		fs.Usage()
		return
	}

	Fetch(FetchOptions{
		Method: GET,
		Path:   fmt.Sprintf("/api/v1/comments/%s/external-links", *commentId),
	})
}
