// Package srt writes subtitles in the SubRip format, the one in .srt files.
package srt

import (
	"fmt"
	"strings"
	"time"
)

// Segment is one piece of speech: when it is said, and its text.
type Segment struct {
	Start time.Duration
	End   time.Duration
	Text  string
}

// Format returns the segments as the text of a SubRip file, numbered from 1
// in the order given. A segment without text is left out. A segment that
// would start before the beginning of the video starts at it, and one that
// would end before it starts ends when it starts.
func Format(segments []Segment) string {
	var b strings.Builder
	number := 0
	for _, segment := range segments {
		text := clean(segment.Text)
		if text == "" {
			continue
		}
		start := max(segment.Start, 0)
		end := max(segment.End, start)
		number++
		fmt.Fprintf(&b, "%d\n%s --> %s\n%s\n\n", number, stamp(start), stamp(end), text)
	}
	return b.String()
}

// clean trims each line of text and drops the empty ones: an empty line
// would end the entry in the file.
func clean(text string) string {
	var lines []string
	for line := range strings.SplitSeq(strings.ReplaceAll(text, "\r", "\n"), "\n") {
		if line = strings.TrimSpace(line); line != "" {
			lines = append(lines, line)
		}
	}
	return strings.Join(lines, "\n")
}

// stamp writes a time the way SubRip does: hours, minutes, seconds and, after
// a comma, milliseconds.
func stamp(at time.Duration) string {
	ms := at.Milliseconds()
	return fmt.Sprintf("%02d:%02d:%02d,%03d", ms/3600000, ms/60000%60, ms/1000%60, ms%1000)
}
