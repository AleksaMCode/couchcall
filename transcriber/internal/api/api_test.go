package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/AleksaMCode/couchcall/transcriber/internal/job"
)

const secret = "s3cret"

// fakeJobs answers with what it was given, and remembers the last request.
type fakeJobs struct {
	started job.Status
	err     error
	known   map[string]job.Status
	got     []job.Request
}

func (j *fakeJobs) Start(req job.Request) (job.Status, error) {
	j.got = append(j.got, req)
	return j.started, j.err
}

func (j *fakeJobs) Status(id string) (job.Status, bool) {
	status, ok := j.known[id]
	return status, ok
}

// ask sends one request to a handler over jobs, and returns the status code
// and the body.
func ask(t *testing.T, jobs Jobs, method, path, body, withSecret string) (int, string) {
	t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if withSecret != "" {
		req.Header.Set(SecretHeader, withSecret)
	}
	rec := httptest.NewRecorder()
	New(jobs, secret, slog.New(slog.NewTextHandler(io.Discard, nil))).ServeHTTP(rec, req)
	if rec.Code != http.StatusNoContent && rec.Header().Get("Content-Type") != "application/json" &&
		rec.Code != http.StatusMethodNotAllowed && rec.Code != http.StatusNotFound {
		t.Errorf("%s %s: content type %q", method, path, rec.Header().Get("Content-Type"))
	}
	return rec.Code, rec.Body.String()
}

func TestStartingAJobAnswersWithTheJob(t *testing.T) {
	jobs := &fakeJobs{started: job.Status{ID: "abc", State: job.StateRunning, Stage: job.StageExtracting}}

	code, body := ask(t, jobs, http.MethodPost, "/jobs", `{"video":"/data/Films/M.mkv","language":"ja"}`, secret)

	if code != http.StatusAccepted {
		t.Fatalf("status %d: %s", code, body)
	}
	if want := (job.Request{Video: "/data/Films/M.mkv", Language: "ja"}); len(jobs.got) != 1 || jobs.got[0] != want {
		t.Errorf("the manager got %+v, want %+v", jobs.got, want)
	}
	var got map[string]any
	if err := json.Unmarshal([]byte(body), &got); err != nil {
		t.Fatalf("the answer is not JSON: %v", err)
	}
	want := map[string]any{
		"id": "abc", "state": "running", "stage": "extracting", "video": "", "language": "",
		"language_detected": false, "chunks_done": 0.0, "chunks_total": 0.0, "percent": 0.0,
		"seconds_left": nil, "subtitle": "", "error": "",
	}
	if fmt.Sprint(got) != fmt.Sprint(want) {
		t.Errorf("answer:\n got %v\nwant %v", got, want)
	}
}

func TestTheLanguageCanBeLeftOut(t *testing.T) {
	jobs := &fakeJobs{}
	if code, body := ask(
		t,
		jobs,
		http.MethodPost,
		"/jobs",
		`{"video":"/data/M.mkv"}`,
		secret,
	); code != http.StatusAccepted {
		t.Fatalf("status %d: %s", code, body)
	}
	if jobs.got[0].Language != "" {
		t.Errorf("language %q, want none", jobs.got[0].Language)
	}
}

func TestWhiteSpaceAroundARequestIsFine(t *testing.T) {
	jobs := &fakeJobs{}
	body := " \n{\"video\":\"/data/M.mkv\"}\r\n\t \n"
	if code, answer := ask(t, jobs, http.MethodPost, "/jobs", body, secret); code != http.StatusAccepted {
		t.Fatalf("status %d: %s", code, answer)
	}
	if len(jobs.got) != 1 || jobs.got[0].Video != "/data/M.mkv" {
		t.Errorf("the manager got %+v", jobs.got)
	}
}

func TestARequestThatCannotBeStartedSaysWhy(t *testing.T) {
	for name, tc := range map[string]struct {
		err  error
		code int
		say  string
	}{
		"cannot be used": {fmt.Errorf("%w: video is not a file", job.ErrInvalid), http.StatusBadRequest, "video is not a file"},
		"file is there":  {fmt.Errorf("%w: /data/M.en.srt", job.ErrExists), http.StatusConflict, "/data/M.en.srt"},
		"too many jobs":  {fmt.Errorf("%w: 2 already", job.ErrFull), http.StatusTooManyRequests, "2 already"},
		"video is busy":  {fmt.Errorf("%w: /data/M.mkv, as de", job.ErrBusy), http.StatusConflict, "as de"},
		"anything else":  {errors.New("disk on fire"), http.StatusInternalServerError, "could not be started"},
	} {
		code, body := ask(t, &fakeJobs{err: tc.err}, http.MethodPost, "/jobs", `{"video":"/data/M.mkv"}`, secret)
		if code != tc.code || !strings.Contains(body, tc.say) {
			t.Errorf("%s: got %d %s, want %d saying %q", name, code, body, tc.code, tc.say)
		}
		if strings.Contains(body, "disk on fire") {
			t.Errorf("%s: the answer gives away the inner error: %s", name, body)
		}
	}
}

func TestABodyThatIsNoRequestIsRefused(t *testing.T) {
	jobs := &fakeJobs{}
	for name, body := range map[string]string{
		"empty":           "",
		"not JSON":        "video=/data/M.mkv",
		"unknown field":   `{"video":"/data/M.mkv","lang":"ja"}`,
		"wrong type":      `{"video":12}`,
		"too large":       `{"video":"` + strings.Repeat("a", maxBody) + `"}`,
		"text after it":   `{"video":"/data/M.mkv"} garbage`,
		"a second one":    `{"video":"/data/M.mkv"}{"video":"/data/N.mkv"}`,
		"an empty one":    `{"video":"/data/M.mkv"} {}`,
		"cut off after":   `{"video":"/data/M.mkv"} {"vid`,
		"too large after": `{"video":"/data/M.mkv"}` + strings.Repeat(" ", maxBody),
	} {
		if code, _ := ask(t, jobs, http.MethodPost, "/jobs", body, secret); code != http.StatusBadRequest {
			t.Errorf("%s: status %d, want 400", name, code)
		}
	}
	if len(jobs.got) != 0 {
		t.Errorf("a refused body reached the manager: %+v", jobs.got)
	}
}

func TestAskingAboutAJob(t *testing.T) {
	left := 80
	jobs := &fakeJobs{known: map[string]job.Status{"abc": {
		ID: "abc", State: job.StateRunning, Stage: job.StageTranscribing, Language: "ja", Detected: true,
		ChunksDone: 2, ChunksTotal: 4, Percent: 50, SecondsLeft: &left,
	}}}

	code, body := ask(t, jobs, http.MethodGet, "/jobs/abc", "", secret)
	if code != http.StatusOK {
		t.Fatalf("status %d: %s", code, body)
	}
	var got job.Status
	if err := json.Unmarshal([]byte(body), &got); err != nil {
		t.Fatalf("the answer is not JSON: %v", err)
	}
	if got.SecondsLeft == nil || *got.SecondsLeft != 80 {
		t.Errorf("seconds left: %v, want 80", got.SecondsLeft)
	}
	got.SecondsLeft = nil
	want := jobs.known["abc"]
	want.SecondsLeft = nil
	if got != want {
		t.Errorf("got %+v, want %+v", got, want)
	}
}

func TestAJobThatIsNotKnownIsSaidToBe(t *testing.T) {
	code, body := ask(t, &fakeJobs{}, http.MethodGet, "/jobs/gone", "", secret)
	if code != http.StatusNotFound || !strings.Contains(body, `"error":"unknown job"`) {
		t.Errorf("got %d %s, want 404 unknown job", code, body)
	}
}

func TestJobsNeedTheSecret(t *testing.T) {
	jobs := &fakeJobs{known: map[string]job.Status{"abc": {ID: "abc"}}}
	for _, given := range []string{"", "wrong", secret + "x", "s3cre"} {
		for _, req := range []struct{ method, path, body string }{
			{http.MethodPost, "/jobs", `{"video":"/data/M.mkv"}`},
			{http.MethodGet, "/jobs/abc", ""},
		} {
			code, body := ask(t, jobs, req.method, req.path, req.body, given)
			if code != http.StatusUnauthorized {
				t.Errorf("%s %s with secret %q: status %d, want 401", req.method, req.path, given, code)
			}
			if strings.Contains(body, secret) {
				t.Errorf("the answer gives the secret away: %s", body)
			}
		}
	}
	if len(jobs.got) != 0 {
		t.Errorf("a request without the secret reached the manager: %+v", jobs.got)
	}
}

func TestTheHealthCheckNeedsNoSecret(t *testing.T) {
	if code, _ := ask(t, &fakeJobs{}, http.MethodGet, "/healthz", "", ""); code != http.StatusNoContent {
		t.Errorf("status %d, want 204", code)
	}
}

func TestOtherAddressesAndMethodsAreNotServed(t *testing.T) {
	for _, req := range []struct {
		method, path string
		code         int
	}{
		{http.MethodGet, "/jobs", http.StatusMethodNotAllowed},
		{http.MethodDelete, "/jobs/abc", http.StatusMethodNotAllowed},
		{http.MethodGet, "/", http.StatusNotFound},
	} {
		if code, _ := ask(t, &fakeJobs{}, req.method, req.path, "", secret); code != req.code {
			t.Errorf("%s %s: status %d, want %d", req.method, req.path, code, req.code)
		}
	}
}

// brokenWriter fails when the answer is written, as a caller that went away.
type brokenWriter struct{ header http.Header }

func (w brokenWriter) Header() http.Header     { return w.header }
func (brokenWriter) WriteHeader(int)           {}
func (brokenWriter) Write([]byte) (int, error) { return 0, errors.New("gone") }

func TestACallerThatWentAwayIsLogged(t *testing.T) {
	var logged strings.Builder
	handler := New(&fakeJobs{}, secret, slog.New(slog.NewTextHandler(&logged, nil)))
	req := httptest.NewRequest(http.MethodGet, "/jobs/abc", http.NoBody)
	req.Header.Set(SecretHeader, secret)

	handler.ServeHTTP(brokenWriter{header: http.Header{}}, req)

	if !strings.Contains(logged.String(), "could not write the answer") {
		t.Errorf("nothing was logged: %q", logged.String())
	}
}
