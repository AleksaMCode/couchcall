package forward

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

var sample = Message{ChatID: 123, MessageID: 42, Text: "get me Saltmarsh Part Two", From: "AM"}

// newClient returns a client for srv that does not wait between attempts.
func newClient(srv *httptest.Server) *Client {
	c := New(srv.URL, "s3cret")
	c.Backoff = func(int) time.Duration { return 0 }
	return c
}

func TestForwardSendsPayloadAndSecret(t *testing.T) {
	var got Message
	var secret, contentType string
	srv := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		secret = r.Header.Get(SecretHeader)
		contentType = r.Header.Get("Content-Type")
		body, _ := io.ReadAll(r.Body)
		if err := json.Unmarshal(body, &got); err != nil {
			t.Errorf("body is not JSON: %v", err)
		}
	}))
	defer srv.Close()

	if err := newClient(srv).Forward(context.Background(), sample); err != nil {
		t.Fatalf("Forward: %v", err)
	}
	if got != sample {
		t.Errorf("payload = %+v, want %+v", got, sample)
	}
	if secret != "s3cret" {
		t.Errorf("secret header = %q", secret)
	}
	if contentType != "application/json" {
		t.Errorf("content type = %q", contentType)
	}
}

func TestForwardRetriesServerErrors(t *testing.T) {
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		if calls.Add(1) < 3 {
			w.WriteHeader(http.StatusBadGateway)
		}
	}))
	defer srv.Close()

	if err := newClient(srv).Forward(context.Background(), sample); err != nil {
		t.Fatalf("Forward: %v", err)
	}
	if calls.Load() != 3 {
		t.Errorf("calls = %d, want 3", calls.Load())
	}
}

func TestForwardGivesUpAfterAllAttempts(t *testing.T) {
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		calls.Add(1)
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer srv.Close()

	err := newClient(srv).Forward(context.Background(), sample)
	if err == nil {
		t.Fatal("expected an error")
	}
	if errors.Is(err, ErrRejected) {
		t.Errorf("server error reported as rejected: %v", err)
	}
	if calls.Load() != 4 {
		t.Errorf("calls = %d, want 4", calls.Load())
	}
}

func TestForwardDoesNotRetryClientErrors(t *testing.T) {
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		calls.Add(1)
		w.WriteHeader(http.StatusForbidden)
	}))
	defer srv.Close()

	err := newClient(srv).Forward(context.Background(), sample)
	if !errors.Is(err, ErrRejected) {
		t.Fatalf("err = %v, want ErrRejected", err)
	}
	if calls.Load() != 1 {
		t.Errorf("calls = %d, want 1", calls.Load())
	}
}

func TestForwardRetriesWhenServerIsDown(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	c := newClient(srv)
	srv.Close() // nothing is listening any more

	var waits int
	c.Backoff = func(int) time.Duration { waits++; return 0 }

	if err := c.Forward(context.Background(), sample); err == nil {
		t.Fatal("expected an error")
	}
	if waits != 3 {
		t.Errorf("waited %d times, want 3", waits)
	}
}

func TestForwardStopsWhenContextIsCancelled(t *testing.T) {
	var calls atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		calls.Add(1)
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer srv.Close()

	ctx, cancel := context.WithCancel(context.Background())
	c := newClient(srv)
	c.Backoff = func(int) time.Duration { cancel(); return time.Hour }

	if err := c.Forward(ctx, sample); !errors.Is(err, context.Canceled) {
		t.Fatalf("err = %v, want context.Canceled", err)
	}
	if calls.Load() != 1 {
		t.Errorf("calls = %d, want 1", calls.Load())
	}
}

func TestDefaultBackoffDoubles(t *testing.T) {
	c := New("http://example.invalid", "x")
	want := []time.Duration{time.Second, 2 * time.Second, 4 * time.Second}
	for i, w := range want {
		if got := c.Backoff(i + 1); got != w {
			t.Errorf("Backoff(%d) = %v, want %v", i+1, got, w)
		}
	}
}

func TestForwardTitleCommandSendsPayload(t *testing.T) {
	var body string
	srv := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		body = string(raw)
	}))
	defer srv.Close()

	cmd := TitleCommand{ChatID: 123, MessageID: 42, Name: "translate", Text: "Metropolis"}
	if err := newClient(srv).ForwardTitleCommand(context.Background(), cmd); err != nil {
		t.Fatalf("ForwardTitleCommand: %v", err)
	}
	if want := `{"chat_id":123,"message_id":42,"command":"translate","text":"Metropolis"}`; body != want {
		t.Errorf("payload = %s, want %s", body, want)
	}
}

func TestForwardCommandSendsPayloadAndSecret(t *testing.T) {
	var body, secret string
	srv := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		secret = r.Header.Get(SecretHeader)
		raw, _ := io.ReadAll(r.Body)
		body = string(raw)
	}))
	defer srv.Close()

	cmd := Command{ChatID: 123, MessageID: 42, Name: "films", Action: ActionLatest, Count: 20}
	if err := newClient(srv).ForwardCommand(context.Background(), cmd); err != nil {
		t.Fatalf("ForwardCommand: %v", err)
	}
	if want := `{"chat_id":123,"message_id":42,"command":"films","action":"latest","count":20}`; body != want {
		t.Errorf("payload = %s, want %s", body, want)
	}
	if secret != "s3cret" {
		t.Errorf("secret header = %q", secret)
	}
}

func TestForwardReportsAnAddressItCannotUse(t *testing.T) {
	c := New("http://n8n\n:5678/webhook", "s3cret") // a line break is not allowed in an address
	c.Backoff = func(int) time.Duration { return 0 }

	err := c.Forward(context.Background(), sample)
	if err == nil || !strings.Contains(err.Error(), "build request") {
		t.Errorf("err = %v, want one that says the request could not be built", err)
	}
}

func TestAskCommandReturnsTheAnswer(t *testing.T) {
	var body string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		body = string(raw)
		_, _ = io.WriteString(w, `{"ok":true,"lines":["Metropolis (1927)"]}`)
	}))
	defer srv.Close()

	answer, err := newClient(srv).AskCommand(context.Background(), Command{Name: "films", Action: ActionAll})
	if err != nil {
		t.Fatalf("AskCommand: %v", err)
	}
	if want := `{"ok":true,"lines":["Metropolis (1927)"]}`; string(answer) != want {
		t.Errorf("answer = %s, want %s", answer, want)
	}
	if want := `{"chat_id":0,"message_id":0,"command":"films","action":"all","count":0}`; body != want {
		t.Errorf("payload = %s, want %s", body, want)
	}
}

func TestAskCommandReturnsNoAnswerOnFailure(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusForbidden)
		_, _ = io.WriteString(w, "wrong secret")
	}))
	defer srv.Close()

	answer, err := newClient(srv).AskCommand(context.Background(), Command{Name: "films", Action: ActionAll})
	if !errors.Is(err, ErrRejected) || answer != nil {
		t.Errorf("AskCommand = (%q, %v), want no answer and ErrRejected", answer, err)
	}
}

func TestAskCommandReportsAnAnswerThatBreaksOff(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		// Promises more than it sends, so the read fails.
		w.Header().Set("Content-Length", "100")
		_, _ = io.WriteString(w, "{")
	}))
	defer srv.Close()

	c := newClient(srv)
	c.Attempts = 1
	if _, err := c.AskCommand(context.Background(), Command{Name: "films"}); err == nil ||
		!strings.Contains(err.Error(), "read the answer") {
		t.Errorf("err = %v, want one that says the answer could not be read", err)
	}
}

func TestAskRequestSendsTheFieldsAndReturnsTheAnswer(t *testing.T) {
	var body string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		body = string(raw)
		_, _ = io.WriteString(w, `{"ok":true,"added":true,"text":"Added."}`)
	}))
	defer srv.Close()

	season, subtitles := 0, false
	req := Request{MediaType: MediaTV, Title: "Lantern Keeper", Season: &season, Subtitles: &subtitles}
	answer, err := newClient(srv).AskRequest(context.Background(), req)
	if err != nil {
		t.Fatalf("AskRequest: %v", err)
	}
	if want := `{"ok":true,"added":true,"text":"Added."}`; string(answer) != want {
		t.Errorf("answer = %s, want %s", answer, want)
	}
	want := `{"chat_id":0,"message_id":0,"text":"","request":{"media_type":"tv","title":"Lantern Keeper",` +
		`"year":null,"season":0,"episode":null,"resolution":null,"subtitles":false,"translate":null}}`
	if body != want {
		t.Errorf("payload = %s, want %s", body, want)
	}
}

func TestStartJobSendsTheCommandTheIDAndTheTitle(t *testing.T) {
	var body string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		body = string(raw)
		_, _ = io.WriteString(w, `{"message":"Workflow was started"}`)
	}))
	defer srv.Close()

	season, language := 2, "de"
	job := Job{
		ID:      "a1b2c3d4",
		Command: "translate",
		Title:   Title{Title: "Lantern Keeper", Season: &season, Language: &language},
	}
	if err := newClient(srv).StartJob(context.Background(), job); err != nil {
		t.Fatalf("StartJob: %v", err)
	}
	want := `{"chat_id":0,"message_id":0,"command":"translate","text":"","job":"a1b2c3d4",` +
		`"title":{"title":"Lantern Keeper","media_type":null,"year":null,"season":2,"episode":null,"language":"de"}}`
	if body != want {
		t.Errorf("payload = %s, want %s", body, want)
	}
}

func TestAskJobsSendsTheIDAndReturnsTheAnswer(t *testing.T) {
	var bodies []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		bodies = append(bodies, string(raw))
		_, _ = io.WriteString(w, `{"ok":true,"jobs":[]}`)
	}))
	defer srv.Close()

	client := newClient(srv)
	for _, id := range []string{"a1b2c3d4", ""} {
		answer, err := client.AskJobs(context.Background(), id)
		if err != nil {
			t.Fatalf("AskJobs(%q): %v", id, err)
		}
		if string(answer) != `{"ok":true,"jobs":[]}` {
			t.Errorf("AskJobs(%q) = %s, want the answer", id, answer)
		}
	}
	if want := []string{`{"id":"a1b2c3d4"}`, `{"id":""}`}; strings.Join(bodies, " ") != strings.Join(want, " ") {
		t.Errorf("payloads = %v, want %v", bodies, want)
	}
}

func TestAskCommandTakesAnAnswerOfExactlyTheLimit(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write(bytes.Repeat([]byte("a"), maxAnswer))
	}))
	defer srv.Close()

	answer, err := newClient(srv).AskCommand(context.Background(), Command{Name: "films", Action: ActionAll})
	if err != nil {
		t.Fatalf("AskCommand: %v", err)
	}
	if len(answer) != maxAnswer {
		t.Errorf("answer has %d bytes, want %d", len(answer), maxAnswer)
	}
}

func TestAskCommandRefusesAnAnswerOverTheLimitAndDoesNotAskAgain(t *testing.T) {
	calls := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		calls++
		_, _ = w.Write(bytes.Repeat([]byte("a"), maxAnswer+1))
	}))
	defer srv.Close()

	answer, err := newClient(srv).AskCommand(context.Background(), Command{Name: "films", Action: ActionAll})
	if !errors.Is(err, ErrTooLarge) {
		t.Errorf("err = %v, want ErrTooLarge", err)
	}
	// Part of an answer must never look like an answer.
	if answer != nil {
		t.Errorf("answer has %d bytes, want none", len(answer))
	}
	if calls != 1 {
		t.Errorf("the webhook was called %d times, want 1", calls)
	}
}

func TestTheCallsThatNeedNoAnswerSucceedOnTheStatusAlone(t *testing.T) {
	ctx := context.Background()
	calls := map[string]func(c *Client) error{
		"Forward":             func(c *Client) error { return c.Forward(ctx, sample) },
		"ForwardCommand":      func(c *Client) error { return c.ForwardCommand(ctx, Command{Name: "films"}) },
		"ForwardTitleCommand": func(c *Client) error { return c.ForwardTitleCommand(ctx, TitleCommand{Name: "subtitles"}) },
		"StartJob":            func(c *Client) error { return c.StartJob(ctx, Job{ID: "a1b2c3d4", Command: "subtitles"}) },
	}
	answers := map[string]http.HandlerFunc{
		// Promises more than it sends, so reading the acknowledgement fails.
		"cut short": func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Length", "100")
			_, _ = io.WriteString(w, "{")
		},
		"too long": func(w http.ResponseWriter, _ *http.Request) {
			_, _ = w.Write(bytes.Repeat([]byte("a"), maxAnswer+1))
		},
	}
	for name, call := range calls {
		for kind, answer := range answers {
			posts := 0
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				posts++
				answer(w, r)
			}))
			// The webhook took it: it is not a failure, and not sent again.
			if err := call(newClient(srv)); err != nil {
				t.Errorf("%s, acknowledgement %s: %v", name, kind, err)
			}
			if posts != 1 {
				t.Errorf("%s, acknowledgement %s: posted %d times, want 1", name, kind, posts)
			}
			srv.Close()
		}
	}
}

func TestTheCallsThatNeedAnAnswerFailWhenItBreaksOff(t *testing.T) {
	ctx := context.Background()
	for name, call := range map[string]func(c *Client) ([]byte, error){
		"AskCommand": func(c *Client) ([]byte, error) { return c.AskCommand(ctx, Command{Name: "films"}) },
		"AskRequest": func(c *Client) ([]byte, error) { return c.AskRequest(ctx, Request{Title: "Metropolis"}) },
		"AskJobs":    func(c *Client) ([]byte, error) { return c.AskJobs(ctx, "") },
	} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Length", "100")
			_, _ = io.WriteString(w, "{")
		}))
		answer, err := call(newClient(srv))
		if err == nil || answer != nil {
			t.Errorf("%s = (%q, %v), want no answer and an error", name, answer, err)
		}
		srv.Close()
	}
}

func TestARedirectIsNotFollowedSoTheSecretStaysWhereItWasSent(t *testing.T) {
	var elsewhere atomic.Int32
	other := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		elsewhere.Add(1)
	}))
	defer other.Close()

	for _, status := range []int{http.StatusMovedPermanently, http.StatusFound, http.StatusTemporaryRedirect, http.StatusPermanentRedirect} {
		var calls atomic.Int32
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			calls.Add(1)
			http.Redirect(w, r, other.URL, status)
		}))

		_, err := newClient(srv).AskCommand(context.Background(), Command{Name: "films", Action: ActionAll})
		if !errors.Is(err, ErrRejected) {
			t.Errorf("status %d: err = %v, want ErrRejected", status, err)
		}
		// Asking again gives the same redirect.
		if calls.Load() != 1 {
			t.Errorf("status %d: the webhook was called %d times, want 1", status, calls.Load())
		}
		srv.Close()
	}
	if elsewhere.Load() != 0 {
		t.Errorf("the redirect was followed %d times, want never", elsewhere.Load())
	}
}
