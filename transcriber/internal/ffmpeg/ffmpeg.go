// Package ffmpeg cuts the sound out of a video with the ffmpeg program.
package ffmpeg

import (
	"bytes"
	"context"
	"encoding/csv"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/AleksaMCode/couchcall/transcriber/internal/job"
)

// listName is the file ffmpeg writes the parts into: one line for each, with
// its name and where it starts and ends in the video.
const listName = "parts.csv"

// errNoSound is what run returns for a video without a sound track.
var errNoSound = errors.New("the video has no sound track")

// Splitter cuts the sound of a video into parts of the same length.
type Splitter struct {
	// Bin is the ffmpeg program: its name, or its path.
	Bin string
	// Chunk is how long a part is.
	Chunk time.Duration

	// run starts the program and waits for it to end.
	run func(ctx context.Context, bin string, args ...string) error
}

// New returns a Splitter that runs the ffmpeg found in PATH.
func New(chunk time.Duration) *Splitter {
	return &Splitter{Bin: "ffmpeg", Chunk: chunk, run: run}
}

// Split writes the first sound track of video into dir, as parts of
// Splitter.Chunk each, and returns them in the order they are heard. A video
// without a sound track has no parts.
//
// The parts are small: one channel at 16 kHz, which is what speech
// recognition listens to anyway, as Opus in an Ogg file. Half an hour is
// about 5 MB.
func (s *Splitter) Split(ctx context.Context, video, dir string) ([]job.Chunk, error) {
	list := filepath.Join(dir, listName)
	err := s.run(ctx, s.Bin,
		"-nostdin", "-hide_banner", "-loglevel", "error",
		"-i", video,
		// The first sound track only: no picture, subtitles or data.
		"-map", "0:a:0", "-vn", "-sn", "-dn",
		"-ac", "1", "-ar", "16000", "-c:a", "libopus", "-b:a", "24k",
		"-f", "segment",
		"-segment_time", strconv.FormatFloat(s.Chunk.Seconds(), 'f', -1, 64),
		// Each part counts its time from zero, so the times in what is
		// heard in it are counted from its beginning.
		"-reset_timestamps", "1",
		"-segment_list", list, "-segment_list_type", "csv",
		filepath.Join(dir, "part-%05d.ogg"),
	)
	if errors.Is(err, errNoSound) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}

	file, err := os.Open(list)
	if err != nil {
		return nil, fmt.Errorf("ffmpeg wrote no list of the parts: %w", err)
	}
	defer file.Close()
	rows, err := csv.NewReader(file).ReadAll()
	if err != nil {
		return nil, fmt.Errorf("the list of the parts cannot be read: %w", err)
	}

	chunks := make([]job.Chunk, 0, len(rows))
	for _, row := range rows {
		// A row is the name of the file, where it starts and where it ends,
		// both in seconds from the beginning of the video.
		if len(row) < 2 {
			return nil, fmt.Errorf("the list of the parts has a line with %d fields", len(row))
		}
		start, err := strconv.ParseFloat(strings.TrimSpace(row[1]), 64)
		if err != nil || start < 0 {
			return nil, fmt.Errorf("the list of the parts has the start %q", row[1])
		}
		chunks = append(chunks, job.Chunk{
			Path:  filepath.Join(dir, filepath.Base(row[0])),
			Start: time.Duration(start * float64(time.Second)),
		})
	}
	return chunks, nil
}

// run starts the program and waits for it. When it fails, the error has the
// last of what the program said about it.
func run(ctx context.Context, bin string, args ...string) error {
	cmd := exec.CommandContext(ctx, bin, args...)
	var said bytes.Buffer
	cmd.Stderr = &said
	if err := cmd.Run(); err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		// What ffmpeg says when "-map 0:a:0" finds nothing.
		if strings.Contains(said.String(), "matches no streams") {
			return errNoSound
		}
		return errors.New(strings.TrimSpace(fmt.Sprintf("ffmpeg: %v: %s", err, tail(said.String()))))
	}
	return nil
}

// tail returns the last lines of text, at most three: ffmpeg says what went
// wrong at the end.
func tail(text string) string {
	lines := strings.Split(strings.TrimSpace(text), "\n")
	return strings.Join(lines[max(0, len(lines)-3):], "; ")
}
