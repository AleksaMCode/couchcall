package ffmpeg

import (
	"context"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/AleksaMCode/couchcall/transcriber/internal/job"
)

// splitWith runs Split with a stand-in for the program that writes list as
// the list of the parts, and returns what the program was started with.
func splitWith(t *testing.T, list string, fail error) (chunks []job.Chunk, args []string, dir string, err error) {
	t.Helper()
	dir = t.TempDir()
	s := &Splitter{Bin: "ffmpeg", Chunk: 5 * time.Minute}
	s.run = func(_ context.Context, bin string, given ...string) error {
		args = append([]string{bin}, given...)
		if fail != nil {
			return fail
		}
		if list == "-" {
			return nil
		}
		return os.WriteFile(filepath.Join(dir, listName), []byte(list), 0o644)
	}
	chunks, err = s.Split(context.Background(), "/data/Films/M.mkv", dir)
	return chunks, args, dir, err
}

func TestSplitReturnsThePartsWithTheirStarts(t *testing.T) {
	chunks, args, dir, err := splitWith(
		t,
		"part-00000.ogg,0.000000,300.006500\npart-00001.ogg,300.006500,600.013000\npart-00002.ogg, 600.013 ,640.5\n",
		nil,
	)
	if err != nil {
		t.Fatalf("Split: %v", err)
	}
	want := []job.Chunk{
		{Path: filepath.Join(dir, "part-00000.ogg"), Start: 0},
		{Path: filepath.Join(dir, "part-00001.ogg"), Start: 300006500 * time.Microsecond},
		{Path: filepath.Join(dir, "part-00002.ogg"), Start: 600013 * time.Millisecond},
	}
	if !slices.Equal(chunks, want) {
		t.Errorf("got %v, want %v", chunks, want)
	}

	line := strings.Join(args, " ")
	for _, part := range []string{
		"ffmpeg -nostdin", "-i /data/Films/M.mkv", "-map 0:a:0 -vn -sn -dn", "-ac 1 -ar 16000 -c:a libopus",
		"-f segment -segment_time 300 -reset_timestamps 1",
		"-segment_list " + filepath.Join(dir, listName) + " -segment_list_type csv",
	} {
		if !strings.Contains(line, part) {
			t.Errorf("the program was started without %q: %s", part, line)
		}
	}
	if last := args[len(args)-1]; last != filepath.Join(dir, "part-%05d.ogg") {
		t.Errorf("the parts are written to %q", last)
	}
}

func TestSplitTakesOnlyTheNameOfAPartFromTheList(t *testing.T) {
	chunks, _, dir, err := splitWith(t, "/somewhere/else/part-00000.ogg,0,10\n", nil)
	if err != nil {
		t.Fatalf("Split: %v", err)
	}
	if want := filepath.Join(dir, "part-00000.ogg"); len(chunks) != 1 || chunks[0].Path != want {
		t.Errorf("got %v, want one part at %s", chunks, want)
	}
}

func TestSplitOfAnEmptyListHasNoParts(t *testing.T) {
	chunks, _, _, err := splitWith(t, "", nil)
	if err != nil || len(chunks) != 0 {
		t.Errorf("got %v and %v, want no parts and no error", chunks, err)
	}
}

func TestSplitOfARealVideoWithoutSoundHasNoParts(t *testing.T) {
	needProgram(t)
	video := filepath.Join(t.TempDir(), "silent.mkv")
	made, err := exec.Command(
		"ffmpeg", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc=d=1:s=160x90", "-an", video,
	).CombinedOutput()
	if err != nil {
		t.Fatalf("could not make a video without sound: %v: %s", err, made)
	}

	chunks, err := New(time.Minute).Split(context.Background(), video, t.TempDir())
	if err != nil || len(chunks) != 0 {
		t.Errorf("got %v and %v, want no parts and no error", chunks, err)
	}
}

func TestSplitFailsWhenTheProgramDoes(t *testing.T) {
	_, _, _, err := splitWith(t, "", errors.New("ffmpeg: exit status 1: no such file"))
	if err == nil || !strings.Contains(err.Error(), "no such file") {
		t.Errorf("got %v, want the error of the program", err)
	}
}

func TestSplitFailsOnAListItCannotUse(t *testing.T) {
	for name, tc := range map[string]struct{ list, say string }{
		"no list":        {"-", "wrote no list"},
		"not a table":    {"\"part,0,1\n", "cannot be read"},
		"a short line":   {"part-00000.ogg\n", "a line with 1 fields"},
		"no number":      {"part-00000.ogg,soon,10\n", `the start "soon"`},
		"before the top": {"part-00000.ogg,-3,10\n", `the start "-3"`},
	} {
		_, _, _, err := splitWith(t, tc.list, nil)
		if err == nil || !strings.Contains(err.Error(), tc.say) {
			t.Errorf("%s: got %v, want an error saying %q", name, err, tc.say)
		}
	}
}

func TestTailKeepsTheLastLines(t *testing.T) {
	if got := tail("one\ntwo\nthree\nfour\n"); got != "two; three; four" {
		t.Errorf("got %q", got)
	}
	if got := tail("only"); got != "only" {
		t.Errorf("got %q", got)
	}
}

// needProgram skips a test on a machine that has no ffmpeg. The pipeline
// installs it, so there these tests always run.
func needProgram(t *testing.T) {
	t.Helper()
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("ffmpeg is not installed")
	}
}

func TestSplitCutsARealSoundFile(t *testing.T) {
	needProgram(t)
	dir := t.TempDir()
	video := filepath.Join(dir, "tone.mkv")
	// Seven seconds of a tone, in a Matroska file as a film would be.
	made := exec.Command("ffmpeg", "-nostdin", "-loglevel", "error",
		"-f", "lavfi", "-i", "sine=frequency=440:duration=7", "-c:a", "aac", video)
	if out, err := made.CombinedOutput(); err != nil {
		t.Fatalf("could not make a sound file: %v: %s", err, out)
	}

	parts := t.TempDir()
	chunks, err := New(3*time.Second).Split(context.Background(), video, parts)
	if err != nil {
		t.Fatalf("Split: %v", err)
	}
	if len(chunks) != 3 {
		t.Fatalf("got %d parts, want 3: %v", len(chunks), chunks)
	}
	for i, chunk := range chunks {
		want := time.Duration(i) * 3 * time.Second
		if off := (chunk.Start - want).Abs(); off > 100*time.Millisecond {
			t.Errorf("part %d starts at %s, want about %s", i, chunk.Start, want)
		}
		if info, err := os.Stat(chunk.Path); err != nil || info.Size() == 0 {
			t.Errorf("part %d is not a file with sound in it: %v", i, err)
		}
	}
}

// probe asks ffprobe for one line of facts about the streams of a file.
func probe(t *testing.T, path, entries string) string {
	t.Helper()
	out, err := exec.Command("ffprobe", "-v", "error",
		"-show_entries", entries, "-of", "csv=p=0", path).Output()
	if err != nil {
		t.Fatalf("ffprobe %s: %v", path, err)
	}
	return strings.Join(strings.Fields(string(out)), " ")
}

// TestSplitTakesTheSoundOutOfARealVideo cuts testdata/interview.mkv, fifteen
// seconds of a real video with a picture and a voice. See testdata/README.md
// for where it comes from.
func TestSplitTakesTheSoundOutOfARealVideo(t *testing.T) {
	needProgram(t)
	if _, err := exec.LookPath("ffprobe"); err != nil {
		t.Skip("ffprobe is not installed")
	}
	video, err := filepath.Abs(filepath.Join("testdata", "interview.mkv"))
	if err != nil {
		t.Fatal(err)
	}
	if got := probe(t, video, "stream=codec_type"); got != "video audio" {
		t.Fatalf("the video has the streams %q, want a picture and a sound", got)
	}

	chunks, err := New(6*time.Second).Split(context.Background(), video, t.TempDir())
	if err != nil {
		t.Fatalf("Split: %v", err)
	}
	if len(chunks) != 3 {
		t.Fatalf("got %d parts, want 3: %v", len(chunks), chunks)
	}

	var whole time.Duration
	for i, chunk := range chunks {
		want := time.Duration(i) * 6 * time.Second
		if off := (chunk.Start - want).Abs(); off > 250*time.Millisecond {
			t.Errorf("part %d starts at %s, want about %s", i, chunk.Start, want)
		}
		// Only the sound is left, as one channel of Opus.
		if got := probe(t, chunk.Path, "stream=codec_type,codec_name,channels"); got != "opus,audio,1" {
			t.Errorf("part %d holds %q, want one Opus sound stream with one channel", i, got)
		}
		length, err := time.ParseDuration(probe(t, chunk.Path, "format=duration") + "s")
		if err != nil {
			t.Fatalf("part %d: its length cannot be read: %v", i, err)
		}
		whole += length
	}
	if off := (whole - 15*time.Second).Abs(); off > 500*time.Millisecond {
		t.Errorf("the parts are %s long together, want about 15s", whole)
	}
}

func TestSplitSaysWhatTheProgramSaid(t *testing.T) {
	needProgram(t)
	dir := t.TempDir()
	noSound := filepath.Join(dir, "text.mkv")
	if err := os.WriteFile(noSound, []byte("not a video"), 0o644); err != nil {
		t.Fatal(err)
	}

	_, err := New(time.Minute).Split(context.Background(), noSound, t.TempDir())
	if err == nil || !strings.HasPrefix(err.Error(), "ffmpeg: exit status") {
		t.Errorf("got %v, want what ffmpeg said", err)
	}
}

func TestSplitStopsWhenTheServiceDoes(t *testing.T) {
	needProgram(t)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err := New(time.Minute).Split(ctx, filepath.Join(t.TempDir(), "any.mkv"), t.TempDir())
	if !errors.Is(err, context.Canceled) {
		t.Errorf("got %v, want context.Canceled", err)
	}
}
