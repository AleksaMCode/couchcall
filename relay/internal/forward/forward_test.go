package forward

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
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
