package job

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/AleksaMCode/couchcall/transcriber/internal/srt"
)

// languageCode is the form of a language: the two-letter code of ISO 639-1.
var languageCode = regexp.MustCompile(`^[a-z]{2}$`)

// IsLanguageCode reports whether language is written the one way a job takes
// and gives it: as the two-letter code of ISO 639-1, in lower case. A request
// names the language that way, a Speech has to tell it that way, and the
// subtitle file is named with it, which is how Bazarr and the rest of the
// stack know a language. One that has no such code cannot be used.
func IsLanguageCode(language string) bool {
	return languageCode.MatchString(language)
}

// Options are the settings of a Manager.
type Options struct {
	// MediaRoot is the folder the videos are in. A video outside it is
	// refused.
	MediaRoot string
	// WorkDir is where the parts of the sound are kept while a job runs.
	// Empty means the temporary folder of the system.
	WorkDir string
	// Attempts is how often one part is given to the Speech at most,
	// including the first time.
	Attempts int
	// Backoff returns how long to wait after the given failed attempt
	// (1 for the first).
	Backoff func(attempt int) time.Duration
	// Jobs is how many jobs may be at work at once. Zero means any number.
	Jobs int
	// Keep is how long a finished job can still be asked about.
	Keep time.Duration
	// Now tells the time (time.Now in production).
	Now func() time.Time
}

// DefaultOptions returns the settings used in production: three attempts for
// a part, waiting 2s and 4s between them, two jobs at once, and a day to ask
// about a finished job.
func DefaultOptions(mediaRoot, workDir string) Options {
	return Options{
		MediaRoot: mediaRoot,
		WorkDir:   workDir,
		Attempts:  3,
		Backoff: func(attempt int) time.Duration {
			return 2 * time.Second << (attempt - 1)
		},
		Jobs: 2,
		Keep: 24 * time.Hour,
		Now:  time.Now,
	}
}

// Manager starts jobs and knows how far each one is. It keeps them in
// memory only: after a restart it knows none of the earlier ones.
type Manager struct {
	ctx    context.Context
	audio  Audio
	speech Speech
	log    *slog.Logger
	opts   Options
	// create opens a new subtitle file for writing (createNew in production).
	create func(path string) (io.WriteCloser, error)

	mu      sync.Mutex
	jobs    map[string]*entry
	running sync.WaitGroup
}

// entry is a job as the Manager keeps it.
type entry struct {
	status Status
	// file is where the video really is, with every link followed.
	file string
	// asked is the language the request named, or empty.
	asked string
	// transcribingSince is when the first part was given to the Speech.
	transcribingSince time.Time
	// finished is when the job ended. It is zero while the job runs.
	finished time.Time
}

// NewManager returns a Manager whose jobs stop when ctx ends.
func NewManager(ctx context.Context, audio Audio, speech Speech, log *slog.Logger, opts Options) *Manager {
	return &Manager{
		ctx: ctx, audio: audio, speech: speech, log: log, opts: opts,
		create: createNew, jobs: map[string]*entry{},
	}
}

// Start begins a job and returns at once, with the job as it is then. The
// work goes on in the background; Status tells how far it is.
//
// A request for a video that a job is already at work on returns that job.
// One that names another language is refused with ErrBusy. The error is
// ErrInvalid when the request cannot be used, and ErrExists when the
// subtitle file it asks for is already there.
func (m *Manager) Start(req Request) (Status, error) {
	video, file, language, err := m.check(req)
	if err != nil {
		return Status{}, err
	}

	m.mu.Lock()
	defer m.mu.Unlock()
	m.forget()
	atWork := 0
	for _, known := range m.jobs {
		if known.status.State != StateRunning {
			continue
		}
		atWork++
		if known.file != file {
			continue
		}
		// The job at work answers only a request for the same thing.
		if known.asked != language {
			return Status{}, fmt.Errorf("%w: %s, %s", ErrBusy, video, spoken(known.asked))
		}
		return m.snapshot(known), nil
	}
	if m.opts.Jobs > 0 && atWork >= m.opts.Jobs {
		return Status{}, fmt.Errorf("%w: %d already, try again when one is done", ErrFull, atWork)
	}
	// Only now: a job at work may have just saved the file itself.
	if language != "" {
		if _, err := os.Lstat(subtitlePath(video, language)); err == nil {
			return Status{}, fmt.Errorf("%w: %s", ErrExists, subtitlePath(video, language))
		}
	}

	started := &entry{file: file, asked: language, status: Status{
		ID:       newID(),
		State:    StateRunning,
		Stage:    StageExtracting,
		Video:    video,
		Language: language,
	}}
	m.jobs[started.status.ID] = started
	m.running.Go(func() { m.run(started.status.ID, video, language) })
	m.log.Info("job started", "id", started.status.ID, "video", video, "language", language)
	return m.snapshot(started), nil
}

// Status returns the job with the given id, and false when there is none:
// it never existed, was forgotten, or belonged to an earlier run of the
// service.
func (m *Manager) Status(id string) (Status, bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.forget()
	known, ok := m.jobs[id]
	if !ok {
		return Status{}, false
	}
	return m.snapshot(known), true
}

// Wait returns when no job is at work any more.
func (m *Manager) Wait() {
	m.running.Wait()
}

// check reads a request: the path of the video, cleaned, where that file
// really is, and the language in lower case.
func (m *Manager) check(req Request) (video, file, language string, err error) {
	language = strings.ToLower(strings.TrimSpace(req.Language))
	if language != "" && !IsLanguageCode(language) {
		return "", "", "", fmt.Errorf("%w: language %q is not a two-letter code", ErrInvalid, req.Language)
	}

	if !filepath.IsAbs(req.Video) {
		return "", "", "", fmt.Errorf("%w: video %q is not a full path", ErrInvalid, req.Video)
	}
	video = filepath.Clean(req.Video)
	inside, err := filepath.Rel(m.opts.MediaRoot, video)
	if err != nil || !filepath.IsLocal(inside) {
		return "", "", "", fmt.Errorf("%w: video %q is not in %s", ErrInvalid, req.Video, m.opts.MediaRoot)
	}
	info, err := os.Stat(video)
	if err != nil || !info.Mode().IsRegular() {
		return "", "", "", fmt.Errorf("%w: video %q is not a file", ErrInvalid, req.Video)
	}
	// The path only looks as if it were inside: a link on the way can lead
	// out. So the file that is read, and the folder the subtitle file is
	// written into, are looked for where they really are. A link that stays
	// inside is fine, and the subtitle file is saved next to the link.
	root, err := filepath.EvalSymlinks(m.opts.MediaRoot)
	if err != nil {
		return "", "", "", fmt.Errorf("the folder of the videos cannot be read: %w", err)
	}
	file, inRoot := within(root, video)
	if _, dirInRoot := within(root, filepath.Dir(video)); !inRoot || !dirInRoot {
		return "", "", "", fmt.Errorf(
			"%w: video %q is a link that leads out of %s",
			ErrInvalid,
			req.Video,
			m.opts.MediaRoot,
		)
	}
	return video, file, language, nil
}

// within follows every link in path, and reports where it leads and whether
// that is in root. root has its own links followed already.
func within(root, path string) (resolved string, ok bool) {
	resolved, err := filepath.EvalSymlinks(path)
	if err != nil {
		return "", false
	}
	inside, err := filepath.Rel(root, resolved)
	return resolved, err == nil && filepath.IsLocal(inside)
}

// spoken says which language a job was asked for.
func spoken(language string) string {
	if language == "" {
		return "in the language it is heard to be"
	}
	return "as " + language
}

// forget drops the jobs that ended longer ago than Options.Keep. The caller
// holds the lock.
func (m *Manager) forget() {
	now := m.opts.Now()
	for id, known := range m.jobs {
		if !known.finished.IsZero() && now.Sub(known.finished) > m.opts.Keep {
			delete(m.jobs, id)
		}
	}
}

// snapshot returns the status of a job with the numbers that follow from
// the others filled in. The caller holds the lock.
func (m *Manager) snapshot(known *entry) Status {
	status := known.status
	switch {
	case status.State == StateDone:
		status.Percent = 100
	case status.ChunksTotal > 0:
		status.Percent = status.ChunksDone * 100 / status.ChunksTotal
	}
	if status.State == StateRunning && status.ChunksDone > 0 && status.ChunksDone < status.ChunksTotal {
		each := m.opts.Now().Sub(known.transcribingSince) / time.Duration(status.ChunksDone)
		left := int((each * time.Duration(status.ChunksTotal-status.ChunksDone)).Round(time.Second) / time.Second)
		status.SecondsLeft = &left
	}
	return status
}

// update changes the job with the given id under the lock.
func (m *Manager) update(id string, change func(known *entry)) {
	m.mu.Lock()
	defer m.mu.Unlock()
	change(m.jobs[id])
}

// run does the work of one job, and notes how it ended.
func (m *Manager) run(id, video, language string) {
	subtitle, err := m.work(id, video, language)
	m.update(id, func(known *entry) {
		known.finished = m.opts.Now()
		if err != nil {
			known.status.State = StateFailed
			known.status.Error = err.Error()
			return
		}
		known.status.State = StateDone
		known.status.Subtitle = subtitle
	})
	if err != nil {
		m.log.Error("job failed", "id", id, "video", video, "error", err)
		return
	}
	m.log.Info("job done", "id", id, "subtitle", subtitle)
}

// work goes through the stages of a job, and returns the path of the
// subtitle file it saved.
func (m *Manager) work(id, video, language string) (string, error) {
	dir, err := os.MkdirTemp(m.opts.WorkDir, "transcriber-")
	if err != nil {
		return "", fmt.Errorf("could not make a folder for the sound: %w", err)
	}
	defer os.RemoveAll(dir)

	chunks, err := m.audio.Split(m.ctx, video, dir)
	if err != nil {
		return "", fmt.Errorf("could not cut the sound out of the video: %w", err)
	}
	if len(chunks) == 0 {
		return "", errors.New("the video has no sound")
	}
	m.update(id, func(known *entry) {
		known.status.Stage = StageTranscribing
		known.status.ChunksTotal = len(chunks)
		known.transcribingSince = m.opts.Now()
	})

	var segments []srt.Segment
	for number, chunk := range chunks {
		heard, err := m.transcribe(chunk, language)
		if err != nil {
			return "", fmt.Errorf("could not transcribe part %d of %d: %w", number+1, len(chunks), err)
		}
		// The first part in which something is said tells the language of
		// the video. The parts after it are listened to in that language,
		// so that one with little speech in it is not taken for another.
		if language == "" && hasSpeech(heard) {
			language = strings.ToLower(strings.TrimSpace(heard.Language))
			if !IsLanguageCode(language) {
				return "", fmt.Errorf(
					"the language of the video was heard as %q, which has no two-letter code to name the subtitle file with",
					heard.Language,
				)
			}
		}
		for _, segment := range heard.Segments {
			segment.Start += chunk.Start
			segment.End += chunk.Start
			segments = append(segments, segment)
		}
		m.update(id, func(known *entry) {
			known.status.ChunksDone = number + 1
			if known.status.Language == "" && language != "" {
				known.status.Language = language
				known.status.Detected = true
			}
		})
	}

	text := srt.Format(segments)
	if language == "" || text == "" {
		return "", errors.New("nothing is said in the video")
	}

	m.update(id, func(known *entry) { known.status.Stage = StageWriting })
	subtitle := subtitlePath(video, language)
	if err := save(m.create, subtitle, text); err != nil {
		if errors.Is(err, fs.ErrExist) {
			return "", fmt.Errorf("%s is already there, and was not replaced", subtitle)
		}
		return "", fmt.Errorf("could not save the subtitle file: %w", err)
	}
	return subtitle, nil
}

// transcribe gives one part to the Speech, again after a failure that may
// pass, until Options.Attempts is reached.
func (m *Manager) transcribe(chunk Chunk, language string) (Transcript, error) {
	for attempt := 1; ; attempt++ {
		heard, err := m.speech.Transcribe(m.ctx, chunk.Path, language)
		if err == nil {
			return heard, nil
		}
		if attempt >= m.opts.Attempts || errors.Is(err, ErrPermanent) || m.ctx.Err() != nil {
			return Transcript{}, err
		}
		m.log.Warn("transcribing a part failed, trying again", "part", chunk.Path, "attempt", attempt, "error", err)
		select {
		case <-time.After(m.opts.Backoff(attempt)):
		case <-m.ctx.Done():
			return Transcript{}, m.ctx.Err()
		}
	}
}

// hasSpeech reports whether anything was said in a part. The language told
// for a part of silence or music means nothing.
func hasSpeech(heard Transcript) bool {
	for _, segment := range heard.Segments {
		if strings.TrimSpace(segment.Text) != "" {
			return true
		}
	}
	return false
}

// subtitlePath returns where the subtitles of a video are saved: next to
// it, under its name, with the language in front of the ending. That is how
// media servers and Bazarr tell the language of a subtitle file.
func subtitlePath(video, language string) string {
	return strings.TrimSuffix(video, filepath.Ext(video)) + "." + language + ".srt"
}

// createNew opens a new file for writing, and fails when there already is
// one: a subtitle that someone made or downloaded is never replaced.
func createNew(path string) (io.WriteCloser, error) {
	return os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o644)
}

// save writes text into a new file that create opens. A file that could not
// be written whole is removed again, so that it is not taken for subtitles
// and does not stand in the way of the next try. That includes a failure of
// the close: some file systems only then say that the disk is full. Only the
// file made here is ever removed: when create fails, there is none.
func save(create func(path string) (io.WriteCloser, error), path, text string) error {
	file, err := create(path)
	if err != nil {
		return err
	}
	_, err = io.WriteString(file, text)
	if closing := file.Close(); err == nil {
		err = closing
	}
	if err != nil {
		_ = os.Remove(path)
	}
	return err
}

// newID returns a name for a job that cannot be guessed.
func newID() string {
	var raw [16]byte
	// rand.Read never fails: it stops the program when the system has no
	// random numbers to give.
	_, _ = rand.Read(raw[:])
	return hex.EncodeToString(raw[:])
}
