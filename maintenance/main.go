package main

import (
	"flag"
	"fmt"
	"os"
	"strings"

	. "videoreview-maintenance/internal/commands"
	. "videoreview-maintenance/internal/lib"
)

// The release build sets this with -ldflags "-X main.version=<tag>".
var version = "dev"

type Command struct {
	Run  func(cmd string, args []string)
	Desc string
	// Runs without the server URL and API token.
	NoServer bool
}

var commands = map[string]Command{
	"bootstrap": {
		Run:  RunBootstrap,
		Desc: "Bootstrap",
	},
	"create-user": {
		Run:  RunCreateUser,
		Desc: "Create user",
	},
	"export-users": {
		Run:  RunExportUsers,
		Desc: "Export users to a CSV file",
	},
	"import-users": {
		Run:  RunImportUsers,
		Desc: "Create and update users from a CSV file",
	},
	"get-videos": {
		Run:  RunGetVideos,
		Desc: "List videos",
	},
	"get-videos-rev": {
		Run:  RunGetVideosRev,
		Desc: "List video revisions",
	},
	"delete-video": {
		Run:  RunDeleteVideo,
		Desc: "Soft delete video",
	},
	"purge-revision": {
		Run:  RunPurgeRevision,
		Desc: "Purge video revision",
	},
	"reencode-video": {
		Run:  RunReencodeVideo,
		Desc: "Re-encode video",
	},
	"upload-video": {
		Run:  RunUploadVideo,
		Desc: "upload video",
	},
	"create-video-tmb": {
		Run:  RunVideoThumbnail,
		Desc: "create video thumbnail",
	},
	"create-video-tmb-all": {
		Run:  RunCreateVideoThumbnailAll,
		Desc: "create video thumbnails for all videos",
	},
	"get-comments": {
		Run:  RunGetComments,
		Desc: "Get comments",
	},
	"annotate-video-rev": {
		Run:  RunAnnotateVideoRev,
		Desc: "Manually set tags and/or summary for a video revision",
	},
	"upload-video-event-context": {
		Run:  RunUploadVideoEventContext,
		Desc: "Upload normalized video event context JSON files",
	},
	"patch-video": {
		Run:  RunPatchVideo,
		Desc: "Update mutable video metadata (e.g. vcsWatchPaths)",
	},
	"check-connection": {
		Run:  RunCheckConnection,
		Desc: "Check that the server URL and API token reach the server",
	},
	"get-issue-status": {
		Run:  RunGetIssueStatus,
		Desc: "Get the tracker status of the issues on a video's comments",
	},
	"get-issue-transitions": {
		Run:  RunGetIssueTransitions,
		Desc: "List the transitions of a comment's issue",
	},
	"transition-issue": {
		Run:  RunTransitionIssue,
		Desc: "Move a comment's issue with a transition",
	},
	"get-external-links": {
		Run:  RunGetExternalLinks,
		Desc: "Get the tracker links of a comment",
	},
	"get-avatar": {
		Run:  RunGetAvatar,
		Desc: "Write a user's avatar to a file",
	},
	"upgrade": {
		Run:      RunUpgrade,
		Desc:     "Update a zip install or a docker compose install to the latest release",
		NoServer: true,
	},
	"start": {
		Run:      RunStart,
		Desc:     "Start the web and worker of a zip install or a docker compose install",
		NoServer: true,
	},
	"stop": {
		Run:      RunStop,
		Desc:     "Stop the web and worker of a zip install or a docker compose install",
		NoServer: true,
	},
	"run-once": {
		Run:      RunRunOnce,
		Desc:     "Convert the videos a zip install has waiting, in the foreground, then exit",
		NoServer: true,
	},
	"version": {
		Run:      func(cmd string, args []string) { fmt.Println(version) },
		Desc:     "Print the release this CLI was built from",
		NoServer: true,
	},
	"warm-vcs-cache": {
		Run:  RunWarmVCSCache,
		Desc: "Pre-warm VCS file cache for a date range (use before users access vcs-changes)",
	},
}

func main() {
	if len(os.Args) < 2 {
		printUsage()
		os.Exit(1)
	}

	fs := flag.NewFlagSet("global", flag.ContinueOnError)
	server := fs.String("server", "", "VideoReview server URL")
	token := fs.String("token", "", "API token")

	if err := fs.Parse(os.Args[1:]); err != nil {
		os.Exit(1)
	}

	args := fs.Args()
	if len(args) == 0 {
		printUsage()
		os.Exit(1)
	}
	cmd := args[0]

	c, ok := commands[cmd]
	if !ok {
		fmt.Fprintln(os.Stderr, "unknown command:", cmd)
		printUsage()
		os.Exit(1)
	}

	if !c.NoServer {
		baseURL := *server
		if baseURL == "" {
			baseURL = os.Getenv("VIDEO_REVIEW_SERVER_URL")
		}
		apiToken := *token
		if apiToken == "" {
			apiToken = os.Getenv("VIDEO_REVIEW_API_TOKEN")
		}

		if baseURL == "" {
			fmt.Fprintln(os.Stderr, "VIDEO_REVIEW_SERVER_URL is not set")
			os.Exit(1)
		}

		if apiToken == "" {
			fmt.Fprintln(os.Stderr, "VIDEO_REVIEW_API_TOKEN is not set")
			os.Exit(1)
		}

		GlobalConfig = Config{
			BaseURL:  strings.TrimRight(baseURL, "/"),
			APIToken: apiToken,
		}
	}

	c.Run(cmd, args[1:])
}

func printUsage() {
	fmt.Fprintln(os.Stderr, "Usage:")
	for name, c := range commands {
		fmt.Fprintf(os.Stderr, "  %s\t%s\n", name, c.Desc)
	}
}
