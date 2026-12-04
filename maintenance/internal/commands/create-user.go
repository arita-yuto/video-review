package commands

import (
	"flag"
	"fmt"
	"os"
	. "videoreview-maintenance/internal/lib"
)

func RunCreateUser(cmd string, args []string) {
	fs := flag.NewFlagSet(cmd, flag.ExitOnError)
	name := fs.String("name", "User", "user name")
	email := fs.String("email", "", "user email")
	pass := fs.String("pass", "", "user password")
	fs.Parse(args)

	if *email == "" || *pass == "" {
		fmt.Fprintln(os.Stderr, "email, pass are required")
		fs.Usage()
		os.Exit(1)
	}

	Fetch(FetchOptions{
		Method: POST,
		Path:   "/api/v1/admin/create-user",
		Json: map[string]any{
			"email":       email,
			"pass":        pass,
			"displayName": name,
		},
	})
}
