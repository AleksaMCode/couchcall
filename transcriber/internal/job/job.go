// Package job turns the speech of a video into a subtitle file.
//
// A job cuts the sound of the video into parts, has each part written down
// as text, and saves the result next to the video. The package does neither
// of the first two itself: it asks an Audio and a Speech for them, so what
// cuts the sound and which service listens to it can be exchanged.
package job

import (
	"context"
	"errors"
	"time"

	"github.com/AleksaMCode/couchcall/transcriber/internal/srt"
)

var (
	// ErrInvalid marks a request that cannot be carried out as it is.
	ErrInvalid = errors.New("invalid request")
	// ErrExists marks a request for a subtitle file that is already there.
	ErrExists = errors.New("subtitle file exists")
	// ErrBusy marks a request for a video that a job is at work on in
	// another language.
	ErrBusy = errors.New("video is being transcribed")
	// ErrFull marks a request that comes while as many jobs are at work as
	// may be at once.
	ErrFull = errors.New("too many videos are being transcribed")
	// ErrPermanent marks a failure of a Speech that trying again cannot
	// mend, such as a request the service refuses.
	ErrPermanent = errors.New("permanent failure")
)

// Chunk is one part of the sound of a video, in a file of its own.
type Chunk struct {
	Path string
	// Start is where the part begins in the video.
	Start time.Duration
}

// Audio cuts the sound out of a video.
type Audio interface {
	// Split writes the sound of video into dir as parts, and returns them in
	// the order they are heard.
	Split(ctx context.Context, video, dir string) ([]Chunk, error)
}

// Transcript is what was said in one part.
type Transcript struct {
	// Language is the two-letter code of the language that was heard.
	Language string
	// Segments have their times counted from the beginning of the part.
	Segments []srt.Segment
}

// Speech writes down what is said in a sound file.
type Speech interface {
	// Transcribe listens to the file at path. language is the two-letter
	// code of the language spoken in it, or empty to have it told.
	Transcribe(ctx context.Context, path, language string) (Transcript, error)
}

// Request asks for the subtitles of one video.
type Request struct {
	// Video is the path of the video file.
	Video string `json:"video"`
	// Language is the two-letter code of the language spoken in the video.
	// When it is empty, the first part with speech in it decides.
	Language string `json:"language"`
}

// State says whether a job is still at work.
type State string

// The states of a job.
const (
	StateRunning State = "running"
	StateDone    State = "done"
	StateFailed  State = "failed"
)

// Stage is the step a job is at, or the step it failed at.
type Stage string

// The stages of a job, in their order.
const (
	StageExtracting   Stage = "extracting"
	StageTranscribing Stage = "transcribing"
	StageWriting      Stage = "writing"
)

// Status is what is known about a job at one moment.
type Status struct {
	ID    string `json:"id"`
	State State  `json:"state"`
	Stage Stage  `json:"stage"`
	Video string `json:"video"`
	// Language is empty until it is known.
	Language string `json:"language"`
	// Detected is true when the language was heard and not given.
	Detected    bool `json:"language_detected"`
	ChunksDone  int  `json:"chunks_done"`
	ChunksTotal int  `json:"chunks_total"`
	Percent     int  `json:"percent"`
	// SecondsLeft is how long the rest will take at the pace so far. It is
	// nil while that cannot be told.
	SecondsLeft *int `json:"seconds_left"`
	// Subtitle is the path of the file that was saved, once the job is done.
	Subtitle string `json:"subtitle"`
	// Error says why the job failed.
	Error string `json:"error"`
}
