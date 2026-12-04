package commands

import (
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	. "videoreview-maintenance/internal/lib"
)

// Writes the user's avatar to out_path and prints the path; prints nothing when the user has none.
func RunGetAvatar(cmd string, args []string) {
	fs := flag.NewFlagSet(cmd, flag.ExitOnError)
	email := fs.String("email", "", "email of the user")
	outPath := fs.String("out_path", "", "file to write the image to")
	fs.Parse(args)

	if *email == "" || *outPath == "" {
		fmt.Fprintln(os.Stderr, "email and out_path are required")
		fs.Usage()
		os.Exit(1)
	}

	query := map[string]string{"email": *email}

	b, err := FetchRaw(FetchOptions{
		Method: GET,
		Path:   "/api/v1/avatar/local",
		Query:  query,
	})
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}

	var local struct {
		AvatarURL string `json:"avatarUrl"`
	}
	if err := json.Unmarshal(b, &local); err != nil {
		fmt.Fprintln(os.Stderr, "failed to unmarshal avatar:", err)
		os.Exit(1)
	}

	var image []byte
	if local.AvatarURL != "" {
		image = downloadAvatar(local.AvatarURL)
	}

	// Jira or Slack stands in for a missing or unreadable uploaded avatar.
	if len(image) == 0 {
		image, err = FetchRaw(FetchOptions{
			Method: GET,
			Path:   "/api/v1/avatar/integration",
			Query:  query,
		})
		if err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
	}

	if len(image) == 0 {
		return
	}

	if err := os.WriteFile(*outPath, image, 0o644); err != nil {
		fmt.Fprintln(os.Stderr, "failed to write avatar:", err)
		os.Exit(1)
	}

	fmt.Println(*outPath)
}

// Nil when the download fails, so the caller falls back to the integration avatar.
func downloadAvatar(avatarURL string) []byte {
	if strings.HasPrefix(avatarURL, "/") {
		b, err := FetchRaw(FetchOptions{
			Method: GET,
			Path:   avatarURL,
		})
		if err != nil {
			return nil
		}
		return b
	}

	// A storage URL on another host is presigned and must not receive the API token.
	resp, err := http.Get(avatarURL)
	if err != nil {
		return nil
	}
	defer resp.Body.Close()

	if resp.StatusCode >= 400 {
		return nil
	}

	b, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil
	}
	return b
}
