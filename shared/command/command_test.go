package command

import (
	"testing"

	"github.com/AleksaMCode/couchcall/shared/forward"
)

func TestParseListing(t *testing.T) {
	t.Parallel()
	tests := []struct {
		args   string
		action string
		count  int
		ok     bool
	}{
		{"all", forward.ActionAll, 0, true},
		{"count", forward.ActionCount, 0, true},
		{"status", forward.ActionStatus, 0, true},
		{" Status ", forward.ActionStatus, 0, true},
		{"ALL", forward.ActionAll, 0, true},
		{"20", forward.ActionLatest, 20, true},
		{"1", forward.ActionLatest, 1, true},
		{"", "", 0, false},
		{"0", "", 0, false},
		{"-3", "", 0, false},
		{"latest", "", 0, false},
		{"all 20", "", 0, false},
		{"2.5", "", 0, false},
	}
	for _, tt := range tests {
		action, count, ok := ParseListing(tt.args)
		if action != tt.action || count != tt.count || ok != tt.ok {
			t.Errorf("ParseListing(%q) = (%q, %d, %v), want (%q, %d, %v)",
				tt.args, action, count, ok, tt.action, tt.count, tt.ok)
		}
	}
}
