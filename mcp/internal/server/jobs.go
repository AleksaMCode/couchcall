package server

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/AleksaMCode/couchcall/shared/command"
	"github.com/AleksaMCode/couchcall/shared/forward"
)

// JobStarter has n8n start the work of a command about subtitles.
type JobStarter interface {
	StartJob(ctx context.Context, job forward.Job) error
}

// JobAsker asks n8n for one job, or for all when id is empty, and returns
// what it answered.
type JobAsker interface {
	AskJobs(ctx context.Context, id string) ([]byte, error)
}

// n8n looks the title up in Radarr, Sonarr and Bazarr before it says what it
// did, which takes a few seconds.
const (
	defaultStartWait = 20 * time.Second
	defaultStartPoll = time.Second
)

// The states of a job, as the workflow notes them.
const (
	stateNotStarted = "not_started"
	stateRunning    = "running"
	stateDone       = "done"
)

// TitleInput names a film, a season or an episode that is in the library.
type TitleInput struct {
	Title   string `json:"title"             jsonschema:"the title of a film or TV show that is in the library, without the year, the season or the episode"`
	Kind    string `json:"kind,omitempty"    jsonschema:"'film' or 'show', only to tell a film and a show of the same name apart"`
	Year    *int   `json:"year,omitempty"    jsonschema:"the year of release, only to tell titles of the same name apart"`
	Season  *int   `json:"season,omitempty"  jsonschema:"for a show: the number of the season. A show needs one"`
	Episode *int   `json:"episode,omitempty" jsonschema:"for a show: the number of one episode of the season. The whole season when left out"`
}

// TranslateInput is what the tool that translates subtitles takes.
type TranslateInput struct {
	TitleInput
	From string `json:"from,omitempty" jsonschema:"the language to translate from, as a two-letter code such as 'de'. The language the server is set up for when left out"`
}

// TranscribeInput is what the tool that makes subtitles from sound takes.
type TranscribeInput struct {
	TitleInput
	Language string `json:"language,omitempty" jsonschema:"the language spoken in the video, as a two-letter code such as 'de'. Worked out from the sound when left out"`
}

// StatusInput is what the tool that says how far the jobs are takes.
type StatusInput struct {
	ID string `json:"id,omitempty" jsonschema:"the id of one job, as the tool that started it gave it. All jobs of the last day when left out"`
}

// addJobTools adds the tools about subtitles, and the one that reads the jobs.
func (t *tools) addJobTools(s *mcp.Server, transcribe bool) {
	closed := false
	// Each adds subtitle files and changes none that is there. Work that is
	// running for a title is not started a second time.
	starts := &mcp.ToolAnnotations{DestructiveHint: &closed, IdempotentHint: true}
	const job = " The work runs as a job in the background: the answer gives its id, and job_status says how far it is."

	mcp.AddTool(s, &mcp.Tool{
		Name:  "find_subtitles",
		Title: "Look for missing subtitles",
		Description: "Has the subtitles looked for that a film, a season or an episode in the library still misses, " +
			"in the languages the server is set up for." + job,
		Annotations: starts,
	}, func(ctx context.Context, _ *mcp.CallToolRequest, in TitleInput) (*mcp.CallToolResult, any, error) {
		return t.start(ctx, command.Subtitles, in, "")
	})
	mcp.AddTool(s, &mcp.Tool{
		Name:  "translate_subtitles",
		Title: "Translate subtitles",
		Description: "Has the subtitles of a film, a season or an episode in the library translated by AI " +
			"into the language the server is set up for. It needs a subtitle file in the language to translate from." + job,
		Annotations: starts,
	}, func(ctx context.Context, _ *mcp.CallToolRequest, in TranslateInput) (*mcp.CallToolResult, any, error) {
		return t.start(ctx, command.Translate, in.TitleInput, in.From)
	})
	if transcribe {
		mcp.AddTool(s, &mcp.Tool{
			Name:  "transcribe",
			Title: "Make subtitles from the sound",
			Description: "Has subtitles made by AI from the sound of one film or one episode in the library, " +
				"for when none can be found. It takes long, from minutes to hours." + job,
			Annotations: starts,
		}, func(ctx context.Context, _ *mcp.CallToolRequest, in TranscribeInput) (*mcp.CallToolResult, any, error) {
			return t.start(ctx, command.Transcribe, in.TitleInput, in.Language)
		})
	}
	mcp.AddTool(s, &mcp.Tool{
		Name:  "job_status",
		Title: "See how far the subtitle jobs are",
		Description: "Says how far the work on subtitles is that these tools started: one job by its id, " +
			"or all jobs of the last day, the newest first. A job that is running says how far it is " +
			"where that is known, and one that has ended says how it went. " +
			"A job that is said to run but was not updated for hours was most likely broken off.",
		Annotations: &mcp.ToolAnnotations{ReadOnlyHint: true, OpenWorldHint: &closed},
	}, t.status)
}

// start has n8n start the work of a command for a title, waits a moment for
// what n8n says it did, and gives that to the client.
func (t *tools) start(
	ctx context.Context, name command.Name, in TitleInput, language string,
) (*mcp.CallToolResult, any, error) {
	title := forward.Title{
		Title:   strings.TrimSpace(in.Title),
		Year:    in.Year,
		Season:  in.Season,
		Episode: in.Episode,
	}
	if title.Title == "" {
		return nil, nil, errors.New("title must not be empty")
	}
	switch strings.ToLower(strings.TrimSpace(in.Kind)) {
	case "":
	case kindFilm:
		title.MediaType = ptr(forward.MediaMovie)
	case kindShow:
		title.MediaType = ptr(forward.MediaTV)
	default:
		return nil, nil, fmt.Errorf("kind is %q, and must be 'film' or 'show'", in.Kind)
	}
	if language = strings.ToLower(strings.TrimSpace(language)); language != "" {
		if !isLanguageCode(language) {
			return nil, nil, fmt.Errorf("%q is not a two-letter language code such as 'de'", language)
		}
		title.Language = &language
	}

	id := newJobID()
	startErr := t.starter.StartJob(ctx, forward.Job{ID: id, Command: string(name), Title: title})
	if startErr != nil {
		t.log.Error("could not ask n8n", "command", name, "job", id, "error", startErr)
		// n8n refused the call, so nothing was started.
		if errors.Is(startErr, forward.ErrRejected) {
			return nil, nil, errUnavailable
		}
	}

	// After any other failure the work may have started all the same: n8n
	// can take the call and its answer get lost. The note of the job tells.
	j, ok := t.await(ctx, id)
	if !ok && startErr != nil {
		return nil, nil, fmt.Errorf(
			"%w It is not known whether the work started: ask job_status about job %s before you try again",
			errUnavailable, id,
		)
	}
	if !ok {
		t.log.Warn("n8n has not said what it did", "command", name, "job", id)
		return textResult(fmt.Sprintf(
			"The command was accepted, but it is not known yet what came of it. Ask job_status about job %s.", id,
		)), nil, nil
	}
	t.log.Info("answered", "command", name, "job", id, "state", j.State)
	if j.State == stateRunning {
		return textResult(fmt.Sprintf("%s\n\nThis is job %s. job_status says how far it is.", j.Text, id)), nil, nil
	}
	return textResult(j.Text), nil, nil
}

// await asks for the job with id until n8n has noted something about it, or
// the wait is over.
func (t *tools) await(ctx context.Context, id string) (job, bool) {
	ctx, cancel := context.WithTimeout(ctx, t.startWait)
	defer cancel()
	for {
		// A failed read is tried again: the note may still come.
		if jobs, err := t.read(ctx, id); err == nil && len(jobs) > 0 {
			return jobs[0], true
		}
		select {
		case <-ctx.Done():
			return job{}, false
		case <-time.After(t.startPoll):
		}
	}
}

// status says how far one job is, or all of them.
func (t *tools) status(ctx context.Context, _ *mcp.CallToolRequest, in StatusInput) (*mcp.CallToolResult, any, error) {
	id := strings.TrimSpace(in.ID)
	jobs, err := t.read(ctx, id)
	if err != nil {
		return nil, nil, err
	}
	if len(jobs) == 0 {
		if id != "" {
			return textResult(fmt.Sprintf(
				"There is no job %s. A job is kept for a day after it was last updated.", id,
			)), nil, nil
		}
		return textResult("No work on subtitles was started here in the last day."), nil, nil
	}
	now := t.now()
	parts := make([]string, 0, len(jobs))
	for _, j := range jobs {
		parts = append(parts, j.describe(now))
	}
	return textResult(strings.Join(parts, "\n\n")), nil, nil
}

// job is one job as the workflow noted it last.
type job struct {
	ID      string `json:"id"`
	Command string `json:"command"`
	Title   string `json:"title"`
	State   string `json:"state"`
	// Text is what a chat would have been told last, and Progress how far
	// the work is, where that is known.
	Text      string    `json:"text"`
	Progress  string    `json:"progress"`
	StartedAt time.Time `json:"started_at"`
	UpdatedAt time.Time `json:"updated_at"`
}

// read asks n8n for the job with id, or for all jobs. An error it returns is
// worded for the client.
func (t *tools) read(ctx context.Context, id string) ([]job, error) {
	raw, err := t.jobs.AskJobs(ctx, id)
	if err != nil {
		t.log.Error("could not ask n8n", "jobs", id, "error", err)
		return nil, errUnavailable
	}
	var a struct {
		OK   bool   `json:"ok"`
		Text string `json:"text"`
		Jobs []job  `json:"jobs"`
	}
	if err := json.Unmarshal(raw, &a); err != nil {
		t.log.Error("n8n gave an answer that is not understood", "jobs", id, "error", err)
		return nil, errUnavailable
	}
	if !a.OK {
		t.log.Warn("the workflow could not answer", "jobs", id, "reason", a.Text)
		if a.Text == "" {
			return nil, errUnavailable
		}
		return nil, errors.New(a.Text)
	}
	return a.Jobs, nil
}

// describe writes the job for the client.
func (j job) describe(now time.Time) string {
	var b strings.Builder
	fmt.Fprintf(&b, "Job %s: /%s", j.ID, j.Command)
	if j.Title != "" {
		b.WriteString(" for " + j.Title)
	}
	b.WriteString("\nState: ")
	switch j.State {
	case stateRunning:
		b.WriteString("running")
		if j.Progress != "" {
			b.WriteString(", " + j.Progress)
		}
	case stateDone:
		b.WriteString("ended")
	case stateNotStarted:
		b.WriteString("did not start")
	default:
		b.WriteString(j.State)
	}
	if !j.StartedAt.IsZero() {
		fmt.Fprintf(&b, "\nStarted %s", ago(now.Sub(j.StartedAt)))
		if !j.UpdatedAt.IsZero() {
			fmt.Fprintf(&b, ", last updated %s", ago(now.Sub(j.UpdatedAt)))
		}
	}
	if j.Text != "" {
		b.WriteString("\n" + j.Text)
	}
	return b.String()
}

// ago writes how long ago something was: "just now", "12 min ago", "3 h 5 min ago".
func ago(d time.Duration) string {
	minutes := int(d / time.Minute)
	switch {
	case minutes < 1:
		return "just now"
	case minutes < 60:
		return fmt.Sprintf("%d min ago", minutes)
	case minutes%60 == 0:
		return fmt.Sprintf("%d h ago", minutes/60)
	default:
		return fmt.Sprintf("%d h %d min ago", minutes/60, minutes%60)
	}
}

func isLanguageCode(s string) bool {
	return len(s) == 2 && s[0] >= 'a' && s[0] <= 'z' && s[1] >= 'a' && s[1] <= 'z'
}

// newJobID returns a short random id: jobs are kept for a day, so eight hex
// digits do not meet.
func newJobID() string {
	raw := make([]byte, 4)
	// It never fails: without random numbers the program is ended.
	_, _ = rand.Read(raw)
	return hex.EncodeToString(raw)
}

func ptr[T any](value T) *T { return &value }
