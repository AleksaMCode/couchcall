package server

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/AleksaMCode/couchcall/shared/forward"
)

// testNow is the time the server under test takes it to be.
var testNow = time.Date(2026, 12, 28, 12, 0, 0, 0, time.UTC)

const (
	running = `{"ok":true,"jobs":[{"id":"JOBID","command":"translate","title":"Lantern Keeper (2022) season 2",` +
		`"state":"running","text":"Starting AI-powered translation.","progress":null,` +
		`"started_at":"2026-12-28T11:48:00.000Z","updated_at":"2026-12-28T11:59:10.000Z"}]}`
	noJobs = `{"ok":true,"jobs":[]}`
)

func TestTheSubtitleToolsStartAJobWithTheFields(t *testing.T) {
	t.Parallel()
	tests := []struct {
		tool    string
		args    map[string]any
		command string
		want    forward.Title
	}{
		{
			"find_subtitles",
			map[string]any{"title": " Metropolis "},
			"subtitles",
			forward.Title{Title: "Metropolis"},
		},
		{
			"find_subtitles",
			map[string]any{"title": "Lantern Keeper", "kind": "Show", "year": 2022, "season": 0},
			"subtitles",
			forward.Title{Title: "Lantern Keeper", MediaType: ptr("tv"), Year: ptr(2022), Season: ptr(0)},
		},
		{
			"translate_subtitles",
			map[string]any{"title": "Lantern Keeper", "season": 2, "episode": 3, "from": " DE "},
			"translate",
			forward.Title{Title: "Lantern Keeper", Season: ptr(2), Episode: ptr(3), Language: ptr("de")},
		},
		{
			"transcribe",
			map[string]any{"title": "Metropolis", "kind": "film", "language": "de"},
			"transcribe",
			forward.Title{Title: "Metropolis", MediaType: ptr("movie"), Language: ptr("de")},
		},
	}
	for _, tt := range tests {
		// The first look finds nothing yet: n8n is still looking the title up.
		asker := &fakeAsker{jobAnswers: []string{noJobs, running}, transcribe: true}
		session, _ := connect(t, asker)

		text, isError := call(t, session, tt.tool, tt.args)
		if len(asker.started) != 1 {
			t.Fatalf("%s %v started %+v, want one job", tt.tool, tt.args, asker.started)
		}
		job := asker.started[0]
		if !regexp.MustCompile(`^[0-9a-f]{8}$`).MatchString(job.ID) {
			t.Errorf("%s: job id = %q, want eight hex digits", tt.tool, job.ID)
		}
		want := "Starting AI-powered translation.\n\nThis is job " + job.ID + ". job_status says how far it is."
		if isError || text != want {
			t.Errorf("%s %v = (%q, error %v), want %q", tt.tool, tt.args, text, isError, want)
		}
		if job.Command != tt.command {
			t.Errorf("%s: command = %q, want %q", tt.tool, job.Command, tt.command)
		}
		got, _ := json.Marshal(job.Title)
		wantTitle, _ := json.Marshal(tt.want)
		if !bytes.Equal(got, wantTitle) {
			t.Errorf("%s %v sent %s, want %s", tt.tool, tt.args, got, wantTitle)
		}
		if len(asker.jobsAsked) != 2 || asker.jobsAsked[1] != job.ID {
			t.Errorf("%s: asked for jobs %v, want twice for %s", tt.tool, asker.jobsAsked, job.ID)
		}
	}
}

func TestAJobThatDidNotStartOrHasEndedGivesOnlyItsText(t *testing.T) {
	t.Parallel()
	for state, text := range map[string]string{
		"not_started": `I couldn't find "Metropolis" in the library.`,
		"done":        "No subtitles were added for Metropolis (1927).",
	} {
		answer, _ := json.Marshal(map[string]any{
			"ok": true, "jobs": []map[string]any{{"id": "JOBID", "state": state, "text": text}},
		})
		session, _ := connect(t, &fakeAsker{jobAnswers: []string{string(answer)}})

		got, isError := call(t, session, "find_subtitles", map[string]any{"title": "Metropolis"})
		if isError || got != text {
			t.Errorf("%s: answer = (%q, error %v), want %q", state, got, isError, text)
		}
	}
}

func TestAJobThatSaysNothingInTimeIsLeftToJobStatus(t *testing.T) {
	t.Parallel()
	for name, asker := range map[string]*fakeAsker{
		"nothing noted": {},
		// The jobs cannot be read for now: the work may have started all the same.
		"not readable": {jobAnswers: []string{`{"ok":false,"text":"I couldn't reach Valkey."}`}},
	} {
		session, logs := connect(t, asker)

		text, isError := call(t, session, "translate_subtitles", map[string]any{"title": "Metropolis"})
		want := "Ask job_status about job " + asker.started[0].ID + "."
		if isError || !strings.Contains(text, "accepted") || !strings.HasSuffix(text, want) {
			t.Errorf("%s: answer = (%q, error %v), want it accepted and to end with %q", name, text, isError, want)
		}
		if len(asker.jobsAsked) < 2 {
			t.Errorf("%s: asked for the job %d times, want more than once", name, len(asker.jobsAsked))
		}
		if !strings.Contains(logs.String(), "n8n has not said what it did") {
			t.Errorf("%s: the log does not say that nothing was heard: %s", name, logs)
		}
	}
}

func TestTheSubtitleToolsRefuseWhatTheyCannotSend(t *testing.T) {
	t.Parallel()
	asker := &fakeAsker{transcribe: true}
	session, _ := connect(t, asker)

	for _, tt := range []struct {
		tool string
		args map[string]any
		want string
	}{
		{"find_subtitles", map[string]any{"title": "  "}, "title must not be empty"},
		{"find_subtitles", map[string]any{"title": "Metropolis", "kind": "series"}, `kind is "series"`},
		{"translate_subtitles", map[string]any{"title": "Metropolis", "from": "german"}, `"german" is not a two-letter`},
		{"transcribe", map[string]any{"title": "Metropolis", "language": "d1"}, `"d1" is not a two-letter`},
		{"translate_subtitles", map[string]any{"from": "de"}, "title"},
	} {
		text, isError := call(t, session, tt.tool, tt.args)
		if !isError || !strings.Contains(text, tt.want) {
			t.Errorf("%s %v = (%q, error %v), want an error that says %q", tt.tool, tt.args, text, isError, tt.want)
		}
	}
	if len(asker.started) != 0 {
		t.Errorf("started %+v, want nothing", asker.started)
	}
}

func TestAJobThatCouldNotBeStartedHidesWhy(t *testing.T) {
	t.Parallel()
	asker := &fakeAsker{startErr: errors.New("dial tcp 172.18.0.5:5678: connection refused")}
	session, logs := connect(t, asker)

	text, isError := call(t, session, "find_subtitles", map[string]any{"title": "Metropolis"})
	if !isError || !strings.Contains(text, "Couchcall is unavailable right now") || strings.Contains(text, "172.18") {
		t.Errorf("answer = (%q, error %v), want that Couchcall is unavailable, without the cause", text, isError)
	}
	if !strings.Contains(logs.String(), "172.18.0.5") {
		t.Errorf("the log does not hold the cause: %s", logs)
	}
	// The start may have reached n8n, so the client gets the id to ask about.
	if len(asker.started) != 1 || !strings.Contains(text, "job_status about job "+asker.started[0].ID) {
		t.Errorf("answer = %q, want the id of the job that may have started", text)
	}
	if len(asker.jobsAsked) == 0 {
		t.Error("did not look whether the job started all the same")
	}
}

func TestAJobThatStartedThoughItsStartFailedIsReported(t *testing.T) {
	t.Parallel()
	// n8n took the call, and its answer was lost.
	asker := &fakeAsker{
		startErr: errors.New("context deadline exceeded"),
		jobAnswers: []string{
			`{"ok":true,"jobs":[]}`,
			`{"ok":true,"jobs":[{"id":"JOBID","state":"running","text":"Looking for subtitles for Metropolis (1927)."}]}`,
		},
	}
	session, _ := connect(t, asker)

	text, isError := call(t, session, "find_subtitles", map[string]any{"title": "Metropolis"})
	if isError || !strings.Contains(text, "Looking for subtitles") ||
		!strings.Contains(text, "This is job "+asker.started[0].ID) {
		t.Errorf("answer = (%q, error %v), want what the job says and its id", text, isError)
	}
}

func TestAJobThatN8nRefusedIsNotLookedFor(t *testing.T) {
	t.Parallel()
	asker := &fakeAsker{startErr: fmt.Errorf("%w: status 403", forward.ErrRejected)}
	session, _ := connect(t, asker)

	text, isError := call(t, session, "find_subtitles", map[string]any{"title": "Metropolis"})
	if !isError || !strings.Contains(text, "Couchcall is unavailable right now") ||
		strings.Contains(text, "job_status") {
		t.Errorf("answer = (%q, error %v), want only that Couchcall is unavailable", text, isError)
	}
	if len(asker.jobsAsked) != 0 {
		t.Errorf("asked for jobs %v, want nothing", asker.jobsAsked)
	}
}

func TestTranscribeIsOfferedOnlyWhenTheTranscriberIsThere(t *testing.T) {
	t.Parallel()
	for _, enabled := range []bool{false, true} {
		session, _ := connect(t, &fakeAsker{transcribe: enabled})
		list, err := session.ListTools(t.Context(), nil)
		if err != nil {
			t.Fatalf("list the tools: %v", err)
		}
		offered := false
		for _, tool := range list.Tools {
			offered = offered || tool.Name == "transcribe"
		}
		if offered != enabled {
			t.Errorf("transcriber %v: transcribe offered = %v", enabled, offered)
		}
	}
}

func TestTheSubtitleToolsDescribeTheFieldsOfATitle(t *testing.T) {
	t.Parallel()
	session, _ := connect(t, &fakeAsker{transcribe: true})
	list, err := session.ListTools(t.Context(), nil)
	if err != nil {
		t.Fatalf("list the tools: %v", err)
	}
	want := map[string]string{
		"find_subtitles":      "episode kind season title year",
		"translate_subtitles": "episode from kind season title year",
		"transcribe":          "episode kind language season title year",
		"job_status":          "id",
	}
	for _, tool := range list.Tools {
		fields, ok := want[tool.Name]
		if !ok {
			continue
		}
		raw, _ := json.Marshal(tool.InputSchema)
		var schema struct {
			Properties map[string]struct {
				Description string `json:"description"`
			} `json:"properties"`
			Required []string `json:"required"`
		}
		if err := json.Unmarshal(raw, &schema); err != nil {
			t.Fatalf("%s: read the schema: %v", tool.Name, err)
		}
		for field := range strings.FieldsSeq(fields) {
			if schema.Properties[field].Description == "" {
				t.Errorf("%s: field %q is missing or has no description", tool.Name, field)
			}
		}
		if len(schema.Properties) != len(strings.Fields(fields)) {
			t.Errorf("%s: fields = %v, want %q", tool.Name, schema.Properties, fields)
		}
		wantRequired := "title"
		if tool.Name == "job_status" {
			wantRequired = ""
		}
		if got := strings.Join(schema.Required, " "); got != wantRequired {
			t.Errorf("%s: required = %q, want %q", tool.Name, got, wantRequired)
		}
	}
}

func TestJobStatusDescribesTheJobs(t *testing.T) {
	t.Parallel()
	const jobs = `{"ok":true,"jobs":[
		{"id":"aaaa1111","command":"transcribe","title":"Metropolis (1927)","state":"running",
		 "text":"Making subtitles for Metropolis (1927) with AI.","progress":"43%, about 12 min left",
		 "started_at":"2026-12-28T11:48:00.000Z","updated_at":"2026-12-28T11:59:30.000Z"},
		{"id":"bbbb2222","command":"subtitles","title":"Lantern Keeper (2022) S02E03","state":"done",
		 "text":"Subtitles added for Lantern Keeper (2022) S02E03: Serbian.","progress":null,
		 "started_at":"2026-12-28T08:55:00.000Z","updated_at":"2026-12-28T09:00:00.000Z"},
		{"id":"cccc3333","command":"translate","title":"Nowhere","state":"not_started",
		 "text":"I couldn't find \"Nowhere\" in the library.","progress":null,
		 "started_at":"2026-12-28T06:00:00.000Z","updated_at":"2026-12-28T06:00:00.000Z"},
		{"id":"dddd4444","command":"translate","title":"","state":"odd","text":"","progress":null}
	]}`
	asker := &fakeAsker{jobAnswers: []string{jobs}}
	session, _ := connect(t, asker)

	text, isError := call(t, session, "job_status", map[string]any{})
	want := strings.Join([]string{
		"Job aaaa1111: /transcribe for Metropolis (1927)\n" +
			"State: running, 43%, about 12 min left\n" +
			"Started 12 min ago, last updated just now\n" +
			"Making subtitles for Metropolis (1927) with AI.",
		"Job bbbb2222: /subtitles for Lantern Keeper (2022) S02E03\n" +
			"State: ended\n" +
			"Started 3 h 5 min ago, last updated 3 h ago\n" +
			"Subtitles added for Lantern Keeper (2022) S02E03: Serbian.",
		"Job cccc3333: /translate for Nowhere\n" +
			"State: did not start\n" +
			"Started 6 h ago, last updated 6 h ago\n" +
			`I couldn't find "Nowhere" in the library.`,
		"Job dddd4444: /translate\nState: odd",
	}, "\n\n")
	if isError || text != want {
		t.Errorf("job_status =\n%s\n(error %v), want\n%s", text, isError, want)
	}
	if len(asker.jobsAsked) != 1 || asker.jobsAsked[0] != "" {
		t.Errorf("asked for jobs %q, want all of them once", asker.jobsAsked)
	}
}

func TestJobStatusAsksForOneJobAndSaysWhenThereIsNone(t *testing.T) {
	t.Parallel()
	asker := &fakeAsker{}
	session, _ := connect(t, asker)

	text, isError := call(t, session, "job_status", map[string]any{"id": " aaaa1111 "})
	if isError || !strings.HasPrefix(text, "There is no job aaaa1111.") {
		t.Errorf("answer = (%q, error %v), want that there is no such job", text, isError)
	}
	if len(asker.jobsAsked) != 1 || asker.jobsAsked[0] != "aaaa1111" {
		t.Errorf("asked for jobs %q, want aaaa1111", asker.jobsAsked)
	}

	text, isError = call(t, session, "job_status", nil)
	if isError || text != "No work on subtitles was started here in the last day." {
		t.Errorf("answer = (%q, error %v), want that nothing was started", text, isError)
	}
}

func TestJobStatusSaysWhenTheJobsCannotBeRead(t *testing.T) {
	t.Parallel()
	for name, tt := range map[string]struct {
		asker *fakeAsker
		want  string
	}{
		"unreachable": {&fakeAsker{err: errors.New("dial tcp 172.18.0.5:5678: refused")}, "Couchcall is unavailable"},
		"not JSON":    {&fakeAsker{jobAnswers: []string{"<html>"}}, "Couchcall is unavailable"},
		"no reason":   {&fakeAsker{jobAnswers: []string{`{"ok":false}`}}, "Couchcall is unavailable"},
		"valkey":      {&fakeAsker{jobAnswers: []string{`{"ok":false,"text":"I couldn't reach Valkey."}`}}, "reach Valkey"},
	} {
		session, logs := connect(t, tt.asker)
		text, isError := call(t, session, "job_status", nil)
		if !isError || !strings.Contains(text, tt.want) || strings.Contains(text, "172.18") {
			t.Errorf("%s: answer = (%q, error %v), want an error that says %q", name, text, isError, tt.want)
		}
		if logs.Len() == 0 {
			t.Errorf("%s: nothing was logged", name)
		}
	}
}
