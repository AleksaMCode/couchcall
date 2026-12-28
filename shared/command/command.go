// Package command names the commands that n8n answers and checks what they
// are given, for every program that sends them: the relay and the MCP server.
package command

import (
	"strconv"
	"strings"

	"github.com/AleksaMCode/couchcall/shared/forward"
)

// Name is a command as n8n knows it, without a leading slash.
type Name string

// The commands that list the library or the active downloads.
const (
	Films Name = "films"
	TV    Name = "tv"
)

// The commands about one title in the library.
const (
	Subtitles  Name = "subtitles"
	Translate  Name = "translate"
	Transcribe Name = "transcribe"
)

// ParseListing reads what a listing command is given: "all", "count",
// "status", or how many of the latest items to list. count is 0 unless a
// number was given.
func ParseListing(args string) (action string, count int, ok bool) {
	switch args = strings.ToLower(strings.TrimSpace(args)); args {
	case forward.ActionAll, forward.ActionCount, forward.ActionStatus:
		return args, 0, true
	}
	n, err := strconv.Atoi(args)
	if err != nil || n < 1 {
		return "", 0, false
	}
	return forward.ActionLatest, n, true
}
