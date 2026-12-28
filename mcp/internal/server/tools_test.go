package server

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/AleksaMCode/couchcall/shared/forward"
)

// fakeAsker answers every command with what answers holds for it, and every
// request with requestAnswer, and notes what it was asked.
type fakeAsker struct {
	answers       map[string]string
	requestAnswer string
	err           error
	asked         []forward.Command
	requested     []forward.Request

	// jobAnswers are what the jobs webhook answers, one for each call; the
	// last one is given again after that. startErr fails the start of a job.
	jobAnswers []string
	startErr   error
	started    []forward.Job
	jobsAsked  []string
	// transcribe says whether the server offers the transcribe tool.
	transcribe bool

	// mu guards asked: commands can be asked at the same time.
	mu sync.Mutex
	// together, when set, holds each command back until as many are asked
	// as it counts.
	together *sync.WaitGroup
}

func (f *fakeAsker) StartJob(_ context.Context, job forward.Job) error {
	f.started = append(f.started, job)
	return f.startErr
}

func (f *fakeAsker) AskJobs(_ context.Context, id string) ([]byte, error) {
	f.jobsAsked = append(f.jobsAsked, id)
	if f.err != nil {
		return nil, f.err
	}
	if len(f.jobAnswers) == 0 {
		return []byte(`{"ok":true,"jobs":[]}`), nil
	}
	answer := f.jobAnswers[min(len(f.jobsAsked), len(f.jobAnswers))-1]
	// The workflow gives back the job that was asked for.
	return []byte(strings.ReplaceAll(answer, "JOBID", id)), nil
}

func (f *fakeAsker) AskRequest(_ context.Context, req forward.Request) ([]byte, error) {
	f.requested = append(f.requested, req)
	if f.err != nil {
		return nil, f.err
	}
	return []byte(f.requestAnswer), nil
}

func (f *fakeAsker) AskCommand(ctx context.Context, cmd forward.Command) ([]byte, error) {
	f.mu.Lock()
	f.asked = append(f.asked, cmd)
	f.mu.Unlock()
	// Two commands asked at the same time are both here before either is
	// answered. One asked after the other never gets its answer.
	if f.together != nil {
		f.together.Done()
		done := make(chan struct{})
		go func() { f.together.Wait(); close(done) }()
		select {
		case <-done:
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-time.After(2 * time.Second):
			return nil, errors.New("the other command was not asked at the same time")
		}
	}
	if f.err != nil {
		return nil, f.err
	}
	return []byte(f.answers[cmd.Name+" "+cmd.Action]), nil
}

// connect returns a client session to a server that asks asker, and the
// server's log.
func connect(t *testing.T, asker *fakeAsker) (*mcp.ClientSession, *bytes.Buffer) {
	t.Helper()
	logs := &bytes.Buffer{}
	s := New(Options{
		Commands: asker, Requests: asker, Starter: asker, Jobs: asker, Transcribe: asker.transcribe,
		Log:       slog.New(slog.NewTextHandler(logs, nil)),
		StartWait: 200 * time.Millisecond, StartPoll: time.Millisecond,
		Now: func() time.Time { return testNow },
	})
	serverSide, clientSide := mcp.NewInMemoryTransports()
	if _, err := s.Connect(t.Context(), serverSide, nil); err != nil {
		t.Fatalf("connect the server: %v", err)
	}
	session, err := mcp.NewClient(&mcp.Implementation{Name: "test", Version: "1"}, nil).
		Connect(t.Context(), clientSide, nil)
	if err != nil {
		t.Fatalf("connect the client: %v", err)
	}
	t.Cleanup(func() { _ = session.Close() })
	return session, logs
}

// call runs a tool and returns its text and whether it reported an error.
func call(t *testing.T, session *mcp.ClientSession, tool string, args map[string]any) (text string, isError bool) {
	t.Helper()
	result, err := session.CallTool(t.Context(), &mcp.CallToolParams{Name: tool, Arguments: args})
	if err != nil {
		t.Fatalf("call %s: %v", tool, err)
	}
	if len(result.Content) != 1 {
		t.Fatalf("%s gave %d pieces of content, want 1", tool, len(result.Content))
	}
	content, ok := result.Content[0].(*mcp.TextContent)
	if !ok {
		t.Fatalf("%s gave %T, want text", tool, result.Content[0])
	}
	return content.Text, result.IsError
}

func TestTheToolsThatListAreOfferedAsReadOnly(t *testing.T) {
	t.Parallel()
	session, _ := connect(t, &fakeAsker{})

	listed, err := session.ListTools(t.Context(), nil)
	if err != nil {
		t.Fatalf("ListTools: %v", err)
	}
	var names []string
	for _, tool := range listed.Tools {
		names = append(names, tool.Name)
		readOnly := tool.Annotations != nil && tool.Annotations.ReadOnlyHint
		if want := strings.HasPrefix(tool.Name, "list_") || tool.Name == "job_status"; readOnly != want {
			t.Errorf("%s: read-only = %v, want %v", tool.Name, readOnly, want)
		}
		if tool.Description == "" {
			t.Errorf("%s has no description", tool.Name)
		}
	}
	if got, want := strings.Join(
		names,
		" ",
	), "find_subtitles job_status list_downloads list_films list_shows request_download translate_subtitles"; got != want {
		t.Errorf("tools = %q, want %q", got, want)
	}
}

func TestListToolsAskTheCommandAndWriteTheList(t *testing.T) {
	t.Parallel()
	tests := []struct {
		tool string
		args map[string]any
		want forward.Command
	}{
		{"list_films", nil, forward.Command{Name: "films", Action: "all"}},
		{"list_films", map[string]any{"show": "all"}, forward.Command{Name: "films", Action: "all"}},
		{"list_films", map[string]any{"show": " Count "}, forward.Command{Name: "films", Action: "count"}},
		{"list_films", map[string]any{"show": "latest"}, forward.Command{Name: "films", Action: "latest", Count: 10}},
		{
			"list_shows",
			map[string]any{"show": "latest", "count": 3},
			forward.Command{Name: "tv", Action: "latest", Count: 3},
		},
		{"list_shows", map[string]any{"show": "all", "count": 3}, forward.Command{Name: "tv", Action: "all"}},
	}
	for _, tt := range tests {
		asker := &fakeAsker{answers: map[string]string{
			tt.want.Name + " " + tt.want.Action: `{"ok":true,"title":"The heading","empty":"Nothing.","lines":["One (1927)","Two","\nA note."]}`,
		}}
		session, _ := connect(t, asker)

		text, isError := call(t, session, tt.tool, tt.args)
		if isError {
			t.Errorf("%s %v reported an error: %s", tt.tool, tt.args, text)
		}
		if want := "The heading\n\n- One (1927)\n- Two\n\nA note."; text != want {
			t.Errorf("%s %v = %q, want %q", tt.tool, tt.args, text, want)
		}
		if len(asker.asked) != 1 || asker.asked[0] != tt.want {
			t.Errorf("%s %v asked %+v, want only %+v", tt.tool, tt.args, asker.asked, tt.want)
		}
	}
}

func TestAListWithoutLinesSaysWhatThereIsToSay(t *testing.T) {
	t.Parallel()
	asker := &fakeAsker{answers: map[string]string{
		"films count": `{"ok":true,"title":"Films in the library: 2","empty":"Films in the library: 2","lines":[]}`,
	}}
	session, _ := connect(t, asker)

	text, isError := call(t, session, "list_films", map[string]any{"show": "count"})
	if isError || text != "Films in the library: 2" {
		t.Errorf("answer = (%q, error %v), want the number", text, isError)
	}
}

func TestListToolsRefuseWhatTheyDoNotKnow(t *testing.T) {
	t.Parallel()
	asker := &fakeAsker{}
	session, _ := connect(t, asker)

	for _, tt := range []struct {
		tool string
		args map[string]any
		want string
	}{
		{"list_films", map[string]any{"show": "newest"}, `show is "newest"`},
		{"list_shows", map[string]any{"show": "latest", "count": -2}, "count must be 1 or more"},
		{"list_films", map[string]any{"show": "latest", "count": 0}, "count must be 1 or more"},
		{"list_downloads", map[string]any{"kind": "music"}, `kind is "music"`},
	} {
		text, isError := call(t, session, tt.tool, tt.args)
		if !isError || !strings.Contains(text, tt.want) {
			t.Errorf("%s %v = (%q, error %v), want an error that says %q", tt.tool, tt.args, text, isError, tt.want)
		}
	}
	if len(asker.asked) != 0 {
		t.Errorf("asked %+v, want nothing", asker.asked)
	}
}

func TestListDownloadsAsksForFilmsAndShows(t *testing.T) {
	t.Parallel()
	answers := map[string]string{
		"films status": `{"ok":true,"title":"Film downloads: 1","empty":"No film.","lines":["Metropolis (1927): 43%, about 12 min left"]}`,
		"tv status":    `{"ok":true,"title":"TV downloads: 0","empty":"No TV show is being downloaded right now.","lines":[]}`,
	}
	tests := []struct {
		args  map[string]any
		want  string
		asked []forward.Command
	}{
		{
			nil,
			"Film downloads: 1\n\n- Metropolis (1927): 43%, about 12 min left\n\nNo TV show is being downloaded right now.",
			[]forward.Command{{Name: "films", Action: "status"}, {Name: "tv", Action: "status"}},
		},
		{
			map[string]any{"kind": "films"},
			"Film downloads: 1\n\n- Metropolis (1927): 43%, about 12 min left",
			[]forward.Command{{Name: "films", Action: "status"}},
		},
		{
			map[string]any{"kind": "Shows"},
			"No TV show is being downloaded right now.",
			[]forward.Command{{Name: "tv", Action: "status"}},
		},
	}
	for _, tt := range tests {
		asker := &fakeAsker{answers: answers}
		session, _ := connect(t, asker)

		text, isError := call(t, session, "list_downloads", tt.args)
		if isError || text != tt.want {
			t.Errorf("list_downloads %v = (%q, error %v), want %q", tt.args, text, isError, tt.want)
		}
		if len(asker.asked) != len(tt.asked) {
			t.Fatalf("list_downloads %v asked %+v, want %+v", tt.args, asker.asked, tt.asked)
		}
		// The two are asked at the same time, so in any order.
		slices.SortFunc(asker.asked, func(a, b forward.Command) int { return strings.Compare(a.Name, b.Name) })
		for i, want := range tt.asked {
			if asker.asked[i] != want {
				t.Errorf("list_downloads %v asked %+v, want %+v", tt.args, asker.asked, tt.asked)
			}
		}
	}
}

func TestTheDownloadsOfBothKindsAreAskedForAtTheSameTime(t *testing.T) {
	t.Parallel()
	together := &sync.WaitGroup{}
	together.Add(2)
	asker := &fakeAsker{together: together, answers: map[string]string{
		"films status": `{"ok":true,"title":"Film downloads: 0","empty":"No film is being downloaded right now.","lines":[]}`,
		"tv status":    `{"ok":true,"title":"TV downloads: 0","empty":"No TV show is being downloaded right now.","lines":[]}`,
	}}
	session, _ := connect(t, asker)

	// Films stay first, whichever is answered first.
	text, isError := call(t, session, "list_downloads", nil)
	want := "No film is being downloaded right now.\n\nNo TV show is being downloaded right now."
	if isError || text != want {
		t.Errorf("list_downloads = (%q, error %v), want %q", text, isError, want)
	}
}

func TestAToolSaysWhatTheWorkflowCouldNotDo(t *testing.T) {
	t.Parallel()
	asker := &fakeAsker{answers: map[string]string{
		"films all":    `{"ok":false,"text":"I couldn't reach Radarr. Check that it is running, then try again."}`,
		"films status": `{"ok":false,"text":"I couldn't reach Radarr. Check that it is running, then try again."}`,
	}}
	session, logs := connect(t, asker)

	for _, tool := range []string{"list_films", "list_downloads"} {
		text, isError := call(t, session, tool, nil)
		if !isError || !strings.Contains(text, "I couldn't reach Radarr.") {
			t.Errorf("%s = (%q, error %v), want the reason as an error", tool, text, isError)
		}
	}
	// The shows are asked for at the same time as the films, and what went
	// wrong with the films is still what the client is told.
	if len(asker.asked) != 3 {
		t.Errorf("asked %+v, want three commands", asker.asked)
	}
	if !strings.Contains(logs.String(), "the workflow could not answer") {
		t.Errorf("log does not say that the workflow could not answer: %s", logs)
	}
}

func TestAToolHidesWhyN8nCouldNotBeAsked(t *testing.T) {
	t.Parallel()
	for name, asker := range map[string]*fakeAsker{
		"unreachable":    {err: errors.New("dial tcp 172.18.0.5:5678: connection refused")},
		"not JSON":       {answers: map[string]string{"tv all": "<html>502</html>"}},
		"no reason":      {answers: map[string]string{"tv all": `{"ok":false}`}},
		"nothing at all": {answers: map[string]string{}},
	} {
		session, logs := connect(t, asker)

		text, isError := call(t, session, "list_shows", nil)
		if !isError || !strings.Contains(text, "Couchcall is unavailable right now") {
			t.Errorf("%s: answer = (%q, error %v), want that Couchcall is unavailable", name, text, isError)
		}
		if strings.Contains(text, "172.18.0.5") || strings.Contains(text, "html") {
			t.Errorf("%s: the answer shows the cause: %q", name, text)
		}
		if logs.Len() == 0 {
			t.Errorf("%s: nothing was logged", name)
		}
	}
}

func TestRequestDownloadSendsTheFieldsAndGivesTheReply(t *testing.T) {
	t.Parallel()
	tests := []struct {
		args map[string]any
		want forward.Request
	}{
		{
			map[string]any{"kind": "film", "title": " Metropolis ", "year": 1927},
			forward.Request{MediaType: "movie", Title: "Metropolis", Year: ptr(1927)},
		},
		{
			map[string]any{"kind": "Film", "title": "Metropolis", "resolution": "2160P", "subtitles": false},
			forward.Request{MediaType: "movie", Title: "Metropolis", Resolution: ptr("2160p"), Subtitles: ptr(false)},
		},
		{
			// Season 0 holds the specials, and is not the same as no season.
			map[string]any{"kind": "show", "title": "Lantern Keeper", "season": 0},
			forward.Request{MediaType: "tv", Title: "Lantern Keeper", Season: ptr(0)},
		},
		{
			map[string]any{
				"kind": "show", "title": "Lantern Keeper", "season": 2, "episode": 3,
				"resolution": "1080p", "subtitles": true, "translate": false,
			},
			forward.Request{
				MediaType: "tv", Title: "Lantern Keeper", Season: ptr(2), Episode: ptr(3),
				Resolution: ptr("1080p"), Subtitles: ptr(true), Translate: ptr(false),
			},
		},
	}
	for _, tt := range tests {
		asker := &fakeAsker{requestAnswer: `{"ok":true,"added":true,"text":"Added it. Searching for a release."}`}
		session, _ := connect(t, asker)

		text, isError := call(t, session, "request_download", tt.args)
		if isError || text != "Added it. Searching for a release." {
			t.Errorf("%v = (%q, error %v), want the reply", tt.args, text, isError)
		}
		if len(asker.requested) != 1 {
			t.Fatalf("%v requested %+v, want one request", tt.args, asker.requested)
		}
		got, err := json.Marshal(asker.requested[0])
		if err != nil {
			t.Fatal(err)
		}
		want, err := json.Marshal(tt.want)
		if err != nil {
			t.Fatal(err)
		}
		if !bytes.Equal(got, want) {
			t.Errorf("%v requested %s, want %s", tt.args, got, want)
		}
	}
}

func TestRequestDownloadGivesTheReplyOfARequestThatAddedNothing(t *testing.T) {
	t.Parallel()
	asker := &fakeAsker{
		requestAnswer: `{"ok":true,"added":false,"text":"Metropolis (1927) is already in the library."}`,
	}
	session, _ := connect(t, asker)

	text, isError := call(t, session, "request_download", map[string]any{"kind": "film", "title": "Metropolis"})
	if isError || text != "Metropolis (1927) is already in the library." {
		t.Errorf("answer = (%q, error %v), want the reply", text, isError)
	}
}

func TestRequestDownloadRefusesWhatItCannotSend(t *testing.T) {
	t.Parallel()
	asker := &fakeAsker{}
	session, _ := connect(t, asker)

	for _, tt := range []struct {
		args map[string]any
		want string
	}{
		{map[string]any{"kind": "music", "title": "Metropolis"}, `kind is "music"`},
		{map[string]any{"kind": "film", "title": "   "}, "title must not be empty"},
		{map[string]any{"kind": "film", "title": "Metropolis", "resolution": "720p"}, `resolution is "720p"`},
		{map[string]any{"title": "Metropolis"}, "kind"},
		{map[string]any{"kind": "show", "title": "Lantern Keeper", "season": "two"}, "season"},
	} {
		text, isError := call(t, session, "request_download", tt.args)
		if !isError || !strings.Contains(text, tt.want) {
			t.Errorf("%v = (%q, error %v), want an error that says %q", tt.args, text, isError, tt.want)
		}
	}
	if len(asker.requested) != 0 {
		t.Errorf("requested %+v, want nothing", asker.requested)
	}
}

func TestRequestDownloadHidesWhyN8nCouldNotBeAsked(t *testing.T) {
	t.Parallel()
	for name, asker := range map[string]*fakeAsker{
		"unreachable": {err: errors.New("dial tcp 172.18.0.5:5678: connection refused")},
		"not JSON":    {requestAnswer: "<html>502</html>"},
		"not ok":      {requestAnswer: `{"ok":false,"text":"x"}`},
		"no text":     {requestAnswer: `{"ok":true,"added":false,"text":""}`},
	} {
		session, logs := connect(t, asker)

		text, isError := call(t, session, "request_download", map[string]any{"kind": "film", "title": "Metropolis"})
		if !isError || !strings.Contains(text, "Couchcall is unavailable right now") {
			t.Errorf("%s: answer = (%q, error %v), want that Couchcall is unavailable", name, text, isError)
		}
		if strings.Contains(text, "172.18.0.5") || strings.Contains(text, "html") {
			t.Errorf("%s: the answer shows the cause: %q", name, text)
		}
		if logs.Len() == 0 {
			t.Errorf("%s: nothing was logged", name)
		}
	}
}

func TestAListThatIsTooLongSaysSoAndWhatToAskInstead(t *testing.T) {
	t.Parallel()
	session, logs := connect(t, &fakeAsker{err: fmt.Errorf("%w: more than 8388608 bytes", forward.ErrTooLarge)})

	text, isError := call(t, session, "list_films", map[string]any{})
	if !isError || !strings.Contains(text, "the list is too long") || !strings.Contains(text, "latest") {
		t.Errorf("answer = (%q, error %v), want that the list is too long", text, isError)
	}
	if !strings.Contains(logs.String(), "too large") {
		t.Errorf("the log does not hold the cause: %s", logs)
	}
}
