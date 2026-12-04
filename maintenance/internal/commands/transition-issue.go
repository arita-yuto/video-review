package commands

import (
	"flag"
	"fmt"
	"os"
	. "videoreview-maintenance/internal/lib"
)

func RunTransitionIssue(cmd string, args []string) {
	fs := flag.NewFlagSet(cmd, flag.ExitOnError)
	commentId := fs.String("comment_id", "", "comment id")
	transitionId := fs.String("transition_id", "", "transition id from get-issue-transitions")
	fs.Parse(args)

	if *commentId == "" || *transitionId == "" {
		fmt.Fprintln(os.Stderr, "comment_id and transition_id are required")
		fs.Usage()
		os.Exit(1)
	}

	Fetch(FetchOptions{
		Method: POST,
		Path:   fmt.Sprintf("/api/v1/comments/%s/transitions", *commentId),
		Json: map[string]any{
			"transitionId": *transitionId,
		},
	})
}
