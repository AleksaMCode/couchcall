package job

import (
	"context"
	"errors"
	"io"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/AleksaMCode/couchcall/transcriber/internal/srt"
)

// fakeAudio returns the parts it was given, and remembers the folder it was
// asked to write them into.
type fakeAudio struct {
	chunks []Chunk
	err    error

	mu  sync.Mutex
	dir string
}

func (a *fakeAudio) Split(_ context.Context, _, dir string) ([]Chunk, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.dir = dir
	return a.chunks, a.err
}

func (a *fakeAudio) usedDir() string {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.dir
}

// call is one request that a fakeSpeech received.
type call struct{ path, language string }

// fakeSpeech answers with what its function returns, and remembers what it
// was asked.
type fakeSpeech struct {
	answer func(number int, c call) (Transcript, error)

	mu    sync.Mutex
	calls []call
}

func (s *fakeSpeech) Transcribe(_ context.Context, path, language string) (Transcript, error) {
	s.mu.Lock()
	s.calls = append(s.calls, call{path, language})
	number := len(s.calls)
	s.mu.Unlock()
	return s.answer(number, call{path, language})
}

func (s *fakeSpeech) asked() []call {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]call(nil), s.calls...)
}

func said(language, text string) Transcript {
	return Transcript{
		Language: language,
		Segments: []srt.Segment{{Start: time.Second, End: 2 * time.Second, Text: text}},
	}
}

// threeParts are the parts of a video of half an hour, ten minutes each.
func threeParts() []Chunk {
	return []Chunk{
		{Path: "0.ogg", Start: 0},
		{Path: "1.ogg", Start: 10 * time.Minute},
		{Path: "2.ogg", Start: 20 * time.Minute},
	}
}

// fixture is a Manager with a video file to work on.
type fixture struct {
	manager *Manager
	audio   *fakeAudio
	speech  *fakeSpeech
	root    string
	video   string
	cancel  context.CancelFunc
}

func newFixture(t *testing.T, answer func(number int, c call) (Transcript, error)) *fixture {
	t.Helper()
	root := t.TempDir()
	video := filepath.Join(root, "Films", "Metropolis (1927)", "Metropolis (1927).mkv")
	if err := os.MkdirAll(filepath.Dir(video), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(video, []byte("video"), 0o644); err != nil {
		t.Fatal(err)
	}

	opts := DefaultOptions(root, t.TempDir())
	opts.Backoff = func(int) time.Duration { return 0 }
	audio := &fakeAudio{chunks: threeParts()}
	speech := &fakeSpeech{answer: answer}
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	manager := NewManager(ctx, audio, speech, slog.New(slog.NewTextHandler(io.Discard, nil)), opts)
	return &fixture{manager: manager, audio: audio, speech: speech, root: root, video: video, cancel: cancel}
}

// finish starts a job for the video of the fixture and returns it as it is
// when it has ended.
func (f *fixture) finish(t *testing.T, language string) Status {
	t.Helper()
	started, err := f.manager.Start(Request{Video: f.video, Language: language})
	if err != nil {
		t.Fatalf("Start: %v", err)
	}
	f.manager.Wait()
	status, ok := f.manager.Status(started.ID)
	if !ok {
		t.Fatalf("job %s is not known", started.ID)
	}
	return status
}

func (f *fixture) subtitle(language string) string {
	return strings.TrimSuffix(f.video, ".mkv") + "." + language + ".srt"
}

func wantFailure(t *testing.T, status Status, stage Stage, text string) {
	t.Helper()
	if status.State != StateFailed || status.Stage != stage {
		t.Errorf("state %s at %s, want failed at %s", status.State, status.Stage, stage)
	}
	if !strings.Contains(status.Error, text) {
		t.Errorf("error %q does not say %q", status.Error, text)
	}
}

func TestTheFirstPartWithSpeechTellsTheLanguage(t *testing.T) {
	f := newFixture(t, func(number int, _ call) (Transcript, error) {
		switch number {
		case 1:
			// Music: a language is named, and nothing is said.
			return Transcript{Language: "en"}, nil
		case 2:
			return said(" JA ", "こんにちは"), nil
		default:
			return said("ja", "さようなら"), nil
		}
	})

	status := f.finish(t, "")

	want := Status{
		ID:          status.ID,
		State:       StateDone,
		Stage:       StageWriting,
		Video:       f.video,
		Language:    "ja",
		Detected:    true,
		ChunksDone:  3,
		ChunksTotal: 3,
		Percent:     100,
		Subtitle:    f.subtitle("ja"),
	}
	if status != want {
		t.Errorf("status:\n got %+v\nwant %+v", status, want)
	}
	wantCalls := []call{{"0.ogg", ""}, {"1.ogg", ""}, {"2.ogg", "ja"}}
	if got := f.speech.asked(); !equalCalls(got, wantCalls) {
		t.Errorf("asked %v, want %v", got, wantCalls)
	}

	saved, err := os.ReadFile(f.subtitle("ja"))
	if err != nil {
		t.Fatalf("the subtitle file was not saved: %v", err)
	}
	wantText := "1\n00:10:01,000 --> 00:10:02,000\nこんにちは\n\n2\n00:20:01,000 --> 00:20:02,000\nさようなら\n\n"
	if string(saved) != wantText {
		t.Errorf("file:\n%s\nwant:\n%s", saved, wantText)
	}
}

func equalCalls(got, want []call) bool {
	if len(got) != len(want) {
		return false
	}
	for i := range got {
		if got[i] != want[i] {
			return false
		}
	}
	return true
}

func TestAGivenLanguageIsUsedForEveryPart(t *testing.T) {
	f := newFixture(t, func(int, call) (Transcript, error) { return said("en", "Hello."), nil })

	status := f.finish(t, " DE ")

	if status.State != StateDone || status.Language != "de" || status.Detected {
		t.Errorf("got %+v, want done in de, not detected", status)
	}
	for _, c := range f.speech.asked() {
		if c.language != "de" {
			t.Errorf("part %s was asked in %q, want de", c.path, c.language)
		}
	}
	if _, err := os.Stat(f.subtitle("de")); err != nil {
		t.Errorf("the subtitle file was not saved: %v", err)
	}
}

func TestTheFolderOfThePartsIsRemoved(t *testing.T) {
	f := newFixture(t, func(int, call) (Transcript, error) { return said("en", "Hello."), nil })
	f.finish(t, "")

	dir := f.audio.usedDir()
	if dir == "" {
		t.Fatal("the audio was given no folder")
	}
	if _, err := os.Stat(dir); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("folder %s is still there (%v)", dir, err)
	}
}

func TestAPartThatFailsIsTriedAgain(t *testing.T) {
	f := newFixture(t, func(number int, _ call) (Transcript, error) {
		if number <= 2 {
			return Transcript{}, errors.New("timeout")
		}
		return said("en", "Hello."), nil
	})

	status := f.finish(t, "")

	if status.State != StateDone {
		t.Fatalf("got %+v, want done", status)
	}
	if got := len(f.speech.asked()); got != 5 {
		t.Errorf("asked %d times, want 5: three for the first part, one for each other", got)
	}
}

func TestAPartThatKeepsFailingEndsTheJob(t *testing.T) {
	f := newFixture(t, func(_ int, c call) (Transcript, error) {
		if c.path == "1.ogg" {
			return Transcript{}, errors.New("timeout")
		}
		return said("en", "Hello."), nil
	})

	status := f.finish(t, "")

	wantFailure(t, status, StageTranscribing, "could not transcribe part 2 of 3: timeout")
	if status.ChunksDone != 1 || status.Percent != 33 || status.SecondsLeft != nil {
		t.Errorf(
			"got %d parts, %d%%, %v left; want 1 part, 33%%, nothing",
			status.ChunksDone,
			status.Percent,
			status.SecondsLeft,
		)
	}
	if got := len(f.speech.asked()); got != 4 {
		t.Errorf("asked %d times, want 4: one for the first part, three for the second", got)
	}
	if _, err := os.Stat(f.subtitle("en")); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("a subtitle file was saved for a job that failed (%v)", err)
	}
}

func TestAFailureThatCannotPassIsNotTriedAgain(t *testing.T) {
	f := newFixture(t, func(int, call) (Transcript, error) {
		return Transcript{}, errors.Join(ErrPermanent, errors.New("the model refuses the format"))
	})

	status := f.finish(t, "")

	wantFailure(t, status, StageTranscribing, "the model refuses the format")
	if got := len(f.speech.asked()); got != 1 {
		t.Errorf("asked %d times, want 1", got)
	}
}

func TestAVideoWhoseSoundCannotBeCutFails(t *testing.T) {
	f := newFixture(t, nil)
	f.audio.err = errors.New("ffmpeg: no such stream")
	wantFailure(t, f.finish(t, ""), StageExtracting, "could not cut the sound out of the video: ffmpeg: no such stream")

	f = newFixture(t, nil)
	f.audio.chunks = nil
	wantFailure(t, f.finish(t, ""), StageExtracting, "the video has no sound")
}

func TestAVideoInWhichNothingIsSaidFails(t *testing.T) {
	f := newFixture(t, func(int, call) (Transcript, error) { return Transcript{Language: "en"}, nil })
	wantFailure(t, f.finish(t, ""), StageTranscribing, "nothing is said in the video")

	// The same with the language given: there is still nothing to save.
	f = newFixture(t, func(int, call) (Transcript, error) { return said("en", "  "), nil })
	wantFailure(t, f.finish(t, "en"), StageTranscribing, "nothing is said in the video")
	if _, err := os.Stat(f.subtitle("en")); !errors.Is(err, os.ErrNotExist) {
		t.Errorf("an empty subtitle file was saved (%v)", err)
	}
}

func TestALanguageThatIsNoCodeFails(t *testing.T) {
	f := newFixture(t, func(int, call) (Transcript, error) { return said("japanese", "こんにちは"), nil })
	wantFailure(
		t,
		f.finish(t, ""),
		StageTranscribing,
		`the language of the video was heard as "japanese", which has no two-letter code`,
	)
}

func TestASubtitleFileThatIsThereIsNotReplaced(t *testing.T) {
	f := newFixture(t, func(int, call) (Transcript, error) { return said("en", "Hello."), nil })
	if err := os.WriteFile(f.subtitle("en"), []byte("made by hand"), 0o644); err != nil {
		t.Fatal(err)
	}

	// With the language given, it is known before any work is done.
	if _, err := f.manager.Start(Request{Video: f.video, Language: "en"}); !errors.Is(err, ErrExists) {
		t.Errorf("Start: got %v, want ErrExists", err)
	}

	// Without it, only once the language was heard.
	status := f.finish(t, "")
	wantFailure(t, status, StageWriting, "is already there, and was not replaced")
	if kept, _ := os.ReadFile(f.subtitle("en")); string(kept) != "made by hand" {
		t.Errorf("the file was changed to %q", kept)
	}
}

func TestAJobThatJustSavedItsFileIsStillTheJobOfTheVideo(t *testing.T) {
	f := newFixture(t, func(int, call) (Transcript, error) { return said("en", "Hello."), nil })
	var again Status
	var err error
	// The file is there, and the job has not yet noted that it is done.
	f.manager.create = func(path string) (io.WriteCloser, error) {
		file, failed := createNew(path)
		again, err = f.manager.Start(Request{Video: f.video, Language: "en"})
		return file, failed
	}
	status := f.finish(t, "en")
	if err != nil || again.ID != status.ID || again.State != StateRunning {
		t.Errorf("got job %q (%s) and %v, want the running job %q", again.ID, again.State, err, status.ID)
	}
	if status.State != StateDone {
		t.Errorf("the job ended as %s: %s", status.State, status.Error)
	}
}

func TestAFileThatCannotBeSavedFails(t *testing.T) {
	var f *fixture
	f = newFixture(t, func(number int, _ call) (Transcript, error) {
		// The folder of the video goes away while the job runs.
		if number == 3 {
			if err := os.RemoveAll(filepath.Dir(f.video)); err != nil {
				return Transcript{}, err
			}
		}
		return said("en", "Hello."), nil
	})
	wantFailure(t, f.finish(t, ""), StageWriting, "could not save the subtitle file")
}

// brokenFile is a file that was made as usual, and then fails where it is
// told to.
type brokenFile struct {
	io.WriteCloser
	writing, closing error
}

func (f brokenFile) Write(text []byte) (int, error) {
	if f.writing != nil {
		return 0, f.writing
	}
	return f.WriteCloser.Write(text)
}

func (f brokenFile) Close() error {
	if err := f.WriteCloser.Close(); err != nil {
		return err
	}
	return f.closing
}

func TestASubtitleFileThatCouldNotBeWrittenWholeIsRemoved(t *testing.T) {
	full := errors.New("no space left on device")
	for name, broken := range map[string]brokenFile{
		"the write fails": {writing: full},
		// Some file systems only say so when the file is closed.
		"the close fails": {closing: full},
	} {
		f := newFixture(t, func(int, call) (Transcript, error) { return said("en", "Hello."), nil })
		f.manager.create = func(path string) (io.WriteCloser, error) {
			file, err := createNew(path)
			broken.WriteCloser = file
			return broken, err
		}
		status := f.finish(t, "")
		wantFailure(t, status, StageWriting, "could not save the subtitle file: no space left on device")
		if _, err := os.Lstat(f.subtitle("en")); !errors.Is(err, fs.ErrNotExist) {
			t.Errorf("%s: the file was left behind: %v", name, err)
		}

		// So the next try, with the language given too, is not turned away.
		f.manager.create = createNew
		if again := f.finish(t, "en"); again.State != StateDone {
			t.Errorf("%s: the next try ended as %s: %s", name, again.State, again.Error)
		}
		if saved, _ := os.ReadFile(f.subtitle("en")); !strings.Contains(string(saved), "Hello.") {
			t.Errorf("%s: the next try saved %q", name, saved)
		}
	}
}

func TestAFolderForTheSoundThatCannotBeMadeFails(t *testing.T) {
	f := newFixture(t, nil)
	f.manager.opts.WorkDir = filepath.Join(f.root, "missing")
	wantFailure(t, f.finish(t, ""), StageExtracting, "could not make a folder for the sound")
}

func TestARequestThatCannotBeUsedIsRefused(t *testing.T) {
	f := newFixture(t, nil)
	outside := filepath.Join(t.TempDir(), "elsewhere.mkv")
	if err := os.WriteFile(outside, []byte("video"), 0o644); err != nil {
		t.Fatal(err)
	}

	for name, req := range map[string]Request{
		"no video":          {},
		"not a full path":   {Video: "Films/Metropolis.mkv"},
		"outside the root":  {Video: outside},
		"climbs out":        {Video: filepath.Join(f.root, "..", filepath.Base(filepath.Dir(outside)), "elsewhere.mkv")},
		"the root itself":   {Video: f.root},
		"a folder":          {Video: filepath.Dir(f.video)},
		"missing":           {Video: filepath.Join(f.root, "Films", "nope.mkv")},
		"a language name":   {Video: f.video, Language: "german"},
		"a three-letter":    {Video: f.video, Language: "deu"},
		"a code with a dot": {Video: f.video, Language: "d."},
	} {
		if _, err := f.manager.Start(req); !errors.Is(err, ErrInvalid) {
			t.Errorf("%s: got %v, want ErrInvalid", name, err)
		}
	}
	if got := len(f.speech.asked()); got != 0 {
		t.Errorf("a refused request was worked on: %d calls", got)
	}
}

// link makes a symbolic link, and skips the test where the system does not
// let this user make one, as Windows does without developer mode.
func link(t *testing.T, target, name string) {
	t.Helper()
	if err := os.Symlink(target, name); err != nil {
		t.Skipf("cannot make a link here: %v", err)
	}
}

func TestALinkThatLeadsOutOfTheRootIsRefused(t *testing.T) {
	f := newFixture(t, nil)
	elsewhere := t.TempDir()
	outside := filepath.Join(elsewhere, "private.mkv")
	if err := os.WriteFile(outside, []byte("video"), 0o644); err != nil {
		t.Fatal(err)
	}
	// A folder inside that is a link to a folder outside.
	folder := filepath.Join(f.root, "linked")
	link(t, elsewhere, folder)
	// A file inside that is a link to a file outside.
	file := filepath.Join(f.root, "Films", "linked.mkv")
	link(t, outside, file)
	// A file in the folder outside that is a link back to a video inside:
	// the video may be read, but its subtitle would be written outside.
	back := filepath.Join(elsewhere, "back.mkv")
	link(t, f.video, back)

	for name, video := range map[string]string{
		"through a linked folder": filepath.Join(folder, "private.mkv"),
		"a linked file":           file,
		"out and back in":         filepath.Join(folder, "back.mkv"),
	} {
		_, err := f.manager.Start(Request{Video: video, Language: "de"})
		if !errors.Is(err, ErrInvalid) || !strings.Contains(err.Error(), "leads out of") {
			t.Errorf("%s: got %v, want it refused as a link that leads out", name, err)
		}
	}
	f.manager.Wait()
	if got := len(f.speech.asked()); got != 0 {
		t.Errorf("a refused request was worked on: %d calls", got)
	}
	if found, _ := filepath.Glob(filepath.Join(elsewhere, "*.srt")); len(found) != 0 {
		t.Errorf("a subtitle file was written outside the root: %v", found)
	}
}

func TestALinkThatStaysInTheRootIsFollowed(t *testing.T) {
	f := newFixture(t, func(int, call) (Transcript, error) { return said("de", "Guten Tag."), nil })
	// The library holds a link to the video, as some setups file them.
	linked := filepath.Join(f.root, "Films", "Linked (1927).mkv")
	link(t, f.video, linked)

	started, err := f.manager.Start(Request{Video: linked})
	if err != nil {
		t.Fatalf("Start: %v", err)
	}
	f.manager.Wait()
	status, _ := f.manager.Status(started.ID)
	// The subtitle belongs next to the link, where the library looks for it.
	want := filepath.Join(f.root, "Films", "Linked (1927).de.srt")
	if status.State != StateDone || status.Subtitle != want {
		t.Fatalf("got %s with %q and error %q, want it done with %q", status.State, status.Subtitle, status.Error, want)
	}
	if _, err := os.Stat(want); err != nil {
		t.Errorf("the subtitle file is not there: %v", err)
	}
}

func TestAVideoNamedThroughALinkIsTheSameVideo(t *testing.T) {
	release := make(chan struct{})
	f := newFixture(t, func(int, call) (Transcript, error) {
		<-release
		return said("en", "Hello."), nil
	})
	link(t, filepath.Join(f.root, "Films"), filepath.Join(f.root, "alias"))
	other := filepath.Join(f.root, "alias", "Metropolis (1927)", filepath.Base(f.video))

	first, err := f.manager.Start(Request{Video: f.video, Language: "en"})
	if err != nil {
		t.Fatalf("Start: %v", err)
	}
	again, err := f.manager.Start(Request{Video: other, Language: "en"})
	if err != nil || again.ID != first.ID {
		t.Errorf("the same video by another path: got job %q and %v, want job %q", again.ID, err, first.ID)
	}
	if _, err := f.manager.Start(Request{Video: other, Language: "ja"}); !errors.Is(err, ErrBusy) {
		t.Errorf("another language by another path: got %v, want ErrBusy", err)
	}

	close(release)
	f.manager.Wait()
	if got := len(f.speech.asked()); got != 3 {
		t.Errorf("the video was listened to in %d calls, want the 3 of one job", got)
	}
}

func TestARootThatCannotBeFollowedFailsTheRequest(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("Windows shortens such a path before it looks at the folders in it")
	}
	f := newFixture(t, nil)
	// It reads as the root, but leads through a folder that is not there.
	f.manager.opts.MediaRoot = filepath.Join(f.root, "gone") + "/.."
	_, err := f.manager.Start(Request{Video: f.video})
	if err == nil || errors.Is(err, ErrInvalid) || !strings.Contains(err.Error(), "cannot be read") {
		t.Errorf("got %v, want the folder of the videos said to be unreadable", err)
	}
}

func TestAVideoIsWorkedOnOnceAtATime(t *testing.T) {
	release := make(chan struct{})
	f := newFixture(t, func(int, call) (Transcript, error) {
		<-release
		return said("en", "Hello."), nil
	})

	first, err := f.manager.Start(Request{Video: f.video})
	if err != nil {
		t.Fatalf("Start: %v", err)
	}
	if first.State != StateRunning || first.Stage != StageExtracting || first.Percent != 0 {
		t.Errorf("a new job is %+v, want running, extracting, 0%%", first)
	}
	// The same file, written another way.
	again, err := f.manager.Start(Request{Video: filepath.Join(filepath.Dir(f.video), ".", filepath.Base(f.video))})
	if err != nil {
		t.Fatalf("Start again: %v", err)
	}
	if again.ID != first.ID {
		t.Errorf("a second job %s was started beside %s", again.ID, first.ID)
	}

	// Another language is another request: it does not get this job.
	if _, err := f.manager.Start(Request{Video: f.video, Language: "ja"}); !errors.Is(err, ErrBusy) {
		t.Errorf("a request for ja while the job runs: got %v, want ErrBusy", err)
	}

	close(release)
	f.manager.Wait()

	// Once it has ended, the video can be asked for again.
	if err := os.Remove(f.subtitle("en")); err != nil {
		t.Fatal(err)
	}
	later, err := f.manager.Start(Request{Video: f.video})
	if err != nil {
		t.Fatalf("Start later: %v", err)
	}
	if later.ID == first.ID {
		t.Error("the finished job was returned for a new request")
	}
	f.manager.Wait()
}

func TestOnlySoManyVideosAreWorkedOnAtOnce(t *testing.T) {
	release := make(chan struct{})
	f := newFixture(t, func(int, call) (Transcript, error) {
		<-release
		return said("en", "Hello."), nil
	})
	videos := []string{f.video}
	for _, name := range []string{"second.mkv", "third.mkv"} {
		video := filepath.Join(f.root, "Films", name)
		if err := os.WriteFile(video, []byte("video"), 0o644); err != nil {
			t.Fatal(err)
		}
		videos = append(videos, video)
	}

	for _, video := range videos[:2] {
		if _, err := f.manager.Start(Request{Video: video}); err != nil {
			t.Fatalf("Start: %v", err)
		}
	}
	if _, err := f.manager.Start(Request{Video: videos[2]}); !errors.Is(err, ErrFull) {
		t.Errorf("a third job: got %v, want ErrFull", err)
	}
	// One that is at work is still answered.
	if _, err := f.manager.Start(Request{Video: videos[0]}); err != nil {
		t.Errorf("asking for a video at work: %v", err)
	}

	close(release)
	f.manager.Wait()
	if _, err := f.manager.Start(Request{Video: videos[2]}); err != nil {
		t.Errorf("a job after the others ended: %v", err)
	}
	f.manager.Wait()
}

func TestAJobThatIsNotKnown(t *testing.T) {
	f := newFixture(t, nil)
	if status, ok := f.manager.Status("nope"); ok {
		t.Errorf("got %+v for a job that never was", status)
	}
}

func TestTheTimeLeftFollowsFromThePaceSoFar(t *testing.T) {
	var mu sync.Mutex
	now := time.Date(2026, 12, 22, 20, 0, 0, 0, time.UTC)
	tick := func(by time.Duration) {
		mu.Lock()
		defer mu.Unlock()
		now = now.Add(by)
	}

	reached := make(chan struct{})
	release := make(chan struct{})
	f := newFixture(t, func(number int, _ call) (Transcript, error) {
		// Each part takes 40 seconds. The job is looked at during the third.
		if number == 3 {
			close(reached)
			<-release
		}
		tick(40 * time.Second)
		return said("en", "Hello."), nil
	})
	f.manager.opts.Now = func() time.Time {
		mu.Lock()
		defer mu.Unlock()
		return now
	}
	f.audio.chunks = append(threeParts(), Chunk{Path: "3.ogg", Start: 30 * time.Minute})

	started, err := f.manager.Start(Request{Video: f.video})
	if err != nil {
		t.Fatalf("Start: %v", err)
	}
	<-reached
	status, _ := f.manager.Status(started.ID)
	if status.Stage != StageTranscribing || status.ChunksDone != 2 || status.ChunksTotal != 4 || status.Percent != 50 {
		t.Errorf("got %+v, want transcribing, 2 of 4, 50%%", status)
	}
	if status.SecondsLeft == nil || *status.SecondsLeft != 80 {
		t.Errorf("seconds left: got %v, want 80", status.SecondsLeft)
	}
	if status.Language != "en" || !status.Detected {
		t.Errorf("language %q, detected %v; want en, heard", status.Language, status.Detected)
	}

	close(release)
	f.manager.Wait()
	status, _ = f.manager.Status(started.ID)
	if status.SecondsLeft != nil {
		t.Errorf("a finished job has %d seconds left", *status.SecondsLeft)
	}
}

func TestAFinishedJobIsForgottenAfterAWhile(t *testing.T) {
	var mu sync.Mutex
	now := time.Date(2026, 12, 22, 20, 0, 0, 0, time.UTC)
	f := newFixture(t, func(int, call) (Transcript, error) { return said("en", "Hello."), nil })
	f.manager.opts.Now = func() time.Time {
		mu.Lock()
		defer mu.Unlock()
		return now
	}
	old := f.finish(t, "")

	other := filepath.Join(f.root, "Films", "other.mkv")
	if err := os.WriteFile(other, []byte("video"), 0o644); err != nil {
		t.Fatal(err)
	}
	start := func() {
		t.Helper()
		if _, err := f.manager.Start(Request{Video: other, Language: "fr"}); err != nil {
			t.Fatalf("Start: %v", err)
		}
		f.manager.Wait()
		if err := os.Remove(strings.TrimSuffix(other, ".mkv") + ".fr.srt"); err != nil {
			t.Fatal(err)
		}
	}

	mu.Lock()
	now = now.Add(23 * time.Hour)
	mu.Unlock()
	start()
	if _, ok := f.manager.Status(old.ID); !ok {
		t.Error("the job was forgotten within a day")
	}

	mu.Lock()
	now = now.Add(2 * time.Hour)
	mu.Unlock()
	start()
	if _, ok := f.manager.Status(old.ID); ok {
		t.Error("the job is still known after more than a day")
	}
}

func TestAFinishedJobIsForgottenEvenWhenNoOtherIsStarted(t *testing.T) {
	now := time.Date(2026, 12, 22, 20, 0, 0, 0, time.UTC)
	f := newFixture(t, func(int, call) (Transcript, error) { return said("en", "Hello."), nil })
	f.manager.opts.Now = func() time.Time { return now }
	old := f.finish(t, "")

	now = now.Add(24 * time.Hour)
	if _, ok := f.manager.Status(old.ID); !ok {
		t.Error("the job was forgotten within a day")
	}
	now = now.Add(time.Second)
	if _, ok := f.manager.Status(old.ID); ok {
		t.Error("the job is still known after more than a day")
	}
}

func TestStoppingTheServiceEndsAJob(t *testing.T) {
	var f *fixture
	f = newFixture(t, func(int, call) (Transcript, error) {
		f.cancel()
		return Transcript{}, context.Canceled
	})

	status := f.finish(t, "")

	wantFailure(t, status, StageTranscribing, "context canceled")
	if got := len(f.speech.asked()); got != 1 {
		t.Errorf("asked %d times after the service stopped, want 1", got)
	}
}

func TestStoppingTheServiceEndsTheWaitBetweenAttempts(t *testing.T) {
	f := newFixture(t, func(int, call) (Transcript, error) { return Transcript{}, errors.New("timeout") })
	f.manager.opts.Backoff = func(int) time.Duration {
		f.cancel()
		return time.Hour
	}

	status := f.finish(t, "")

	wantFailure(t, status, StageTranscribing, "context canceled")
}

func TestDefaultOptionsWaitLongerAfterEachAttempt(t *testing.T) {
	opts := DefaultOptions("/data", "")
	if opts.Attempts != 3 || opts.Keep != 24*time.Hour {
		t.Errorf("got %d attempts, kept %s", opts.Attempts, opts.Keep)
	}
	if first, second := opts.Backoff(1), opts.Backoff(2); first != 2*time.Second || second != 4*time.Second {
		t.Errorf("waits %s and %s, want 2s and 4s", first, second)
	}
	if opts.Now().IsZero() {
		t.Error("Now does not tell the time")
	}
}
