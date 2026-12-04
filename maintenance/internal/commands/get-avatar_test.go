package commands

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"videoreview-maintenance/internal/lib"
)

func TestAvatarDownloadKeepsTheAPITokenOffOtherHosts(t *testing.T) {
	image := []byte("avatar image bytes")

	var storageToken string
	storageCalls := 0
	storage := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		storageCalls++
		storageToken = r.Header.Get("x-api-token")
		w.Write(image)
	}))
	t.Cleanup(storage.Close)

	app := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/avatar/local" {
			t.Errorf("unexpected request to %s", r.URL.Path)
			w.WriteHeader(http.StatusNotFound)
			return
		}

		json.NewEncoder(w).Encode(map[string]string{"avatarUrl": storage.URL + "/a.png"})
	}))
	t.Cleanup(app.Close)

	saved := lib.GlobalConfig
	t.Cleanup(func() {
		lib.GlobalConfig = saved
	})
	lib.GlobalConfig = lib.Config{BaseURL: app.URL, APIToken: "test-token"}

	outPath := filepath.Join(t.TempDir(), "avatar")
	RunGetAvatar("get-avatar", []string{"--email", "x@example.com", "--out_path", outPath})

	if storageCalls != 1 {
		t.Fatalf("storage received %d requests, want 1", storageCalls)
	}

	if storageToken != "" {
		t.Errorf("storage received x-api-token %q, want none", storageToken)
	}

	written, err := os.ReadFile(outPath)
	if err != nil {
		t.Fatal(err)
	}

	if !bytes.Equal(written, image) {
		t.Errorf("avatar file = %q, want %q", written, image)
	}
}
