package commands

import (
	"bytes"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	. "videoreview-maintenance/internal/lib"
)

func RunVideoThumbnail(cmd string, args []string) {
	fs := flag.NewFlagSet(cmd, flag.ExitOnError)
	videoId := fs.String("video_id", "", "video id")
	fs.Parse(args)

	if *videoId == "" {
		fmt.Fprintln(os.Stderr, "videoId is required")
		fs.Usage()
		os.Exit(1)
	}

	if err := createVideoThumbnail(*videoId); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}

	fmt.Println("thumbnail uploaded successfully")
}

func createVideoThumbnail(videoId string) error {
	b, err := FetchRaw(FetchOptions{
		Method: GET,
		Path:   fmt.Sprintf("/api/v1/media/download?videoId=%s", videoId),
	})
	if err != nil {
		return fmt.Errorf("error fetching video: %w", err)
	}

	tmpVideo, err := os.CreateTemp("", "videoreview-*.mp4")
	if err != nil {
		return fmt.Errorf("failed to create temp file: %w", err)
	}
	defer os.Remove(tmpVideo.Name())
	defer tmpVideo.Close()

	if _, err := tmpVideo.Write(b); err != nil {
		return fmt.Errorf("failed to write video: %w", err)
	}

	thumbPath := tmpVideo.Name() + ".png"
	ffmpegCmd := exec.Command(
		"ffmpeg",
		"-y",
		"-i", tmpVideo.Name(),
		"-ss", "00:00:01",
		"-vframes", "1",
		thumbPath,
	)

	ffmpegCmd.Stdout = os.Stdout
	ffmpegCmd.Stderr = os.Stderr

	if err := ffmpegCmd.Run(); err != nil {
		return fmt.Errorf("failed to generate thumbnail: %w", err)
	}

	body := &bytes.Buffer{}
	writer := multipart.NewWriter(body)

	file, err := os.Open(thumbPath)
	if err != nil {
		return fmt.Errorf("failed to open thumbnail file: %w", err)
	}
	defer file.Close()

	err = writer.WriteField("videoId", videoId)
	if err != nil {
		return fmt.Errorf("failed to write videoId field: %w", err)
	}

	part, err := writer.CreateFormFile("file", filepath.Base(thumbPath))
	if err != nil {
		return fmt.Errorf("failed to create multipart file: %w", err)
	}
	_, err = io.Copy(part, file)
	if err != nil {
		return fmt.Errorf("failed to write file to multipart: %w", err)
	}
	writer.Close()

	req, err := http.NewRequest("PUT", GlobalConfig.BaseURL+"/api/v1/thumbnail/upload", body)
	if err != nil {
		return fmt.Errorf("failed to create request for upload: %w", err)
	}
	req.Header.Set("Content-Type", writer.FormDataContentType())
	req.Header.Set("x-api-token", GlobalConfig.APIToken)

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return fmt.Errorf("failed to upload thumbnail: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		b, _ := io.ReadAll(resp.Body)
		return fmt.Errorf("failed to upload thumbnail: status %d: %s", resp.StatusCode, string(b))
	}

	return nil
}

func RunCreateVideoThumbnailAll(cmd string, args []string) {
	fs := flag.NewFlagSet(cmd, flag.ExitOnError)
	fs.Parse(args)

	var videos []Video
	{
		b, err := FetchRaw(FetchOptions{
			Method: GET,
			Path:   "/api/v1/videos",
		})
		if err != nil {
			fmt.Fprintln(os.Stderr, "failed to fetch videos:", err)
			os.Exit(1)
		}
		err = json.Unmarshal(b, &videos)
		if err != nil {
			fmt.Fprintln(os.Stderr, "failed to unmarshal videos:", err)
			os.Exit(1)
		}
	}

	fmt.Printf("found %d videos\n", len(videos))

	failed := false
	for _, v := range videos {
		fmt.Println("▶ create thumbnail:", v.ID)
		if err := createVideoThumbnail(v.ID); err != nil {
			fmt.Fprintln(os.Stderr, err)
			failed = true
			continue
		}
		fmt.Println("thumbnail uploaded successfully")
	}

	if failed {
		os.Exit(1)
	}
}
