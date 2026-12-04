package commands

import (
	"flag"
	"fmt"
	"os"
	. "videoreview-maintenance/internal/lib"
)

func RunGetIssueTransitions(cmd string, args []string) {
	fs := flag.NewFlagSet(cmd, flag.ExitOnError)
	commentId := fs.String("comment_id", "", "comment id")
	fs.Parse(args)

	if *commentId == "" {
		fmt.Fprintln(os.Stderr, "comment_id is required")
		fs.Usage()
		os.Exit(1)
	}

	Fetch(FetchOptions{
		Method: GET,
		Path:   fmt.Sprintf("/api/v1/comments/%s/transitions", *commentId),
	})
}
