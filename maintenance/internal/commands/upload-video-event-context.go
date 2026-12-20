package commands

import (
	"bytes"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	. "videoreview-maintenance/internal/lib"
)

func RunUploadVideoEventContext(cmd string, args []string) {
	fs := flag.NewFlagSet(cmd, flag.ExitOnError)
	videoId := fs.String("video_rev_id", "", "video revision id")
	jsonPath := fs.String("json_path", "", "path to JSON file containing events array")
	fs.Parse(args)

	if *videoId == "" || *jsonPath == "" {
		fmt.Fprintln(os.Stderr, "video_rev_id, json_path are required")
		fs.Usage()
		os.Exit(1)
	}

	fileBytes, err := os.ReadFile(*jsonPath)
	if err != nil {
		fmt.Fprintln(os.Stderr, "failed to read json file:", err)
		os.Exit(1)
	}

	var events json.RawMessage
	if err := json.Unmarshal(fileBytes, &events); err != nil {
		fmt.Fprintln(os.Stderr, "failed to parse json file:", err)
		os.Exit(1)
	}

	payload := map[string]any{
		"events": events,
	}
	bodyBytes, err := json.Marshal(payload)
	if err != nil {
		fmt.Fprintln(os.Stderr, "failed to encode request body:", err)
		os.Exit(1)
	}

	req, err := http.NewRequest("PUT", fmt.Sprintf("%s/api/v1/videos/%s/metadata/upload", GlobalConfig.BaseURL, *videoId), bytes.NewReader(bodyBytes))
	if err != nil {
		fmt.Fprintln(os.Stderr, "failed to create request:", err)
		os.Exit(1)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("x-api-token", GlobalConfig.APIToken)

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		fmt.Fprintln(os.Stderr, "failed to upload events:", err)
		os.Exit(1)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		b, _ := io.ReadAll(resp.Body)
		fmt.Fprintf(os.Stderr, "failed to upload events: status %d: %s\n", resp.StatusCode, string(b))
		os.Exit(1)
	}
	fmt.Println("events uploaded successfully")
}
