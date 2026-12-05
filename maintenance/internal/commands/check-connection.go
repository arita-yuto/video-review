package commands

import (
	. "videoreview-maintenance/internal/lib"
)

func RunCheckConnection(cmd string, args []string) {
	// A cheap route that still goes through the token check.
	Fetch(FetchOptions{
		Method: GET,
		Path:   "/api/v1/config/url-schema",
	})
}
