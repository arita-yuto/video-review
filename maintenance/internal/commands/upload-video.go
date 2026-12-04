package commands

import (
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	. "videoreview-maintenance/internal/lib"
)

func RunUploadVideo(cmd string, args []string) {
	fs := flag.NewFlagSet(cmd, flag.ExitOnError)
	title := fs.String("title", "", "title of the video")
	folderKey := fs.String("folder_key", "", "folder key for the video")
	scenePath := fs.String("scene_path", "", "scene path of the video")
	videoPath := fs.String("video_path", "", "path to the video file")
	vcsWatchPaths := fs.String("vcs_watch_paths", "", "comma-separated list of file paths to watch for VCS changes")
	fs.Parse(args)

	if *title == "" || *folderKey == "" {
		fmt.Fprintln(os.Stderr, "title, folder_key and scene_path are required")
		fs.Usage()
		os.Exit(1)
	}

	if *videoPath == "" {
		fmt.Fprintln(os.Stderr, "video_path is required")
		fs.Usage()
		os.Exit(1)
	}

	if _, err := os.Stat(*videoPath); err != nil {
		fmt.Fprintln(os.Stderr, "video file does not exist or cannot be accessed:", err)
		os.Exit(1)
	}

	var session UploadSessionWithURL
	{
		b, err := FetchRaw(FetchOptions{
			Method: POST,
			Path:   "/api/v1/videos/upload/init",
			Form: map[string]string{
				"folderKey":     *folderKey,
				"title":         *title,
				"scenePath":     *scenePath,
				"vcsWatchPaths": *vcsWatchPaths,
			},
		})
		if err != nil {
			fmt.Fprintln(os.Stderr, "failed to fetch upload session:", err)
			os.Exit(1)
		}
		if err := json.Unmarshal(b, &session); err != nil {
			fmt.Fprintln(os.Stderr, "failed to unmarshal upload session:", err)
			os.Exit(1)
		}
	}

	file, err := os.Open(*videoPath)
	if err != nil {
		fmt.Fprintln(os.Stderr, "failed to open video file:", err)
		os.Exit(1)
	}
	defer file.Close()

	if session.Session.Storage == "s3" {
		// S3 upload
		req, err := http.NewRequest("PUT", session.URL, file)
		if err != nil {
			fmt.Fprintln(os.Stderr, "failed to create request for S3 upload:", err)
			os.Exit(1)
		}
		req.Header.Set("Content-Type", "video/mp4")
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			fmt.Fprintln(os.Stderr, "failed to upload to S3:", err)
			os.Exit(1)
		}
		defer resp.Body.Close()
		if resp.StatusCode >= 400 {
			b, _ := io.ReadAll(resp.Body)
			fmt.Fprintf(os.Stderr, "failed to upload to S3: status %d: %s\n", resp.StatusCode, string(b))
			os.Exit(1)
		}
	} else {
		// Chunked upload: the bytes go up in pieces, so an upload size limit in front of the
		// server never sees the whole file at once.
		info, err := file.Stat()
		if err != nil {
			fmt.Fprintln(os.Stderr, "failed to read video file size:", err)
			os.Exit(1)
		}

		uploader := newTusUploader(GlobalConfig.BaseURL+session.URL, GlobalConfig.APIToken, session.ChunkSize)
		if err := uploader.Upload(file, info.Size(), session.Session.ID); err != nil {
			fmt.Fprintln(os.Stderr, "failed to upload video:", err)
			os.Exit(1)
		}
	}

	Fetch(FetchOptions{
		Method: POST,
		Path:   "/api/v1/videos/upload/finish",
		Query: map[string]string{
			"session_id": session.Session.ID,
		},
	})
}
