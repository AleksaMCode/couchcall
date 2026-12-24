package main

import (
	"context"
	"io"
	"log/slog"
	"net"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/AleksaMCode/couchcall/transcriber/internal/config"
	"github.com/AleksaMCode/couchcall/transcriber/internal/job"
)

// noAudio stands in for ffmpeg: no job is started in these tests.
type noAudio struct{}

func (noAudio) Split(context.Context, string, string) ([]job.Chunk, error) { return nil, nil }

// freeAddr returns an address on this machine that nothing listens on.
func freeAddr(t *testing.T) string {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	return listener.Addr().String()
}

func settings(t *testing.T, addr string) config.Config {
	t.Helper()
	return config.Config{
		Addr:          addr,
		Secret:        "secret",
		MediaRoot:     t.TempDir(),
		APIURL:        "http://127.0.0.1:1/",
		OpenRouterKey: "key",
		Model:         "model",
		Chunk:         time.Minute,
	}
}

func TestRunServesUntilItIsStopped(t *testing.T) {
	addr := freeAddr(t)
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- run(ctx, settings(t, addr), noAudio{}, slog.New(slog.NewTextHandler(io.Discard, nil))) }()

	var answered bool
	for range 100 {
		resp, err := http.Get("http://" + addr + "/healthz")
		if err == nil {
			resp.Body.Close()
			answered = resp.StatusCode == http.StatusNoContent
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if !answered {
		t.Error("the service did not answer its health check")
	}

	cancel()
	select {
	case err := <-done:
		if err != nil {
			t.Errorf("run: %v", err)
		}
	case <-time.After(15 * time.Second):
		t.Fatal("run did not return after it was stopped")
	}
}

func TestABodyThatDoesNotArriveEndsTheConnection(t *testing.T) {
	readTimeout = 300 * time.Millisecond
	t.Cleanup(func() { readTimeout = 30 * time.Second })
	addr := freeAddr(t)
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- run(ctx, settings(t, addr), noAudio{}, slog.New(slog.NewTextHandler(io.Discard, nil))) }()
	t.Cleanup(func() {
		cancel()
		if err := <-done; err != nil {
			t.Errorf("run: %v", err)
		}
	})

	var conn net.Conn
	for range 100 {
		var err error
		if conn, err = net.Dial("tcp", addr); err == nil {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if conn == nil {
		t.Fatal("the service cannot be reached")
	}
	defer conn.Close()

	// No secret, and one byte of the hundred that were promised.
	request := "POST /jobs HTTP/1.1\r\nHost: x\r\nContent-Length: 100\r\n\r\n{"
	if _, err := conn.Write([]byte(request)); err != nil {
		t.Fatal(err)
	}
	_ = conn.SetReadDeadline(time.Now().Add(5 * time.Second))
	answer, err := io.ReadAll(conn)
	if err != nil {
		t.Fatalf("the connection was still open after 5s: %v", err)
	}
	if !strings.HasPrefix(string(answer), "HTTP/1.1 401") {
		t.Errorf("got %q, want it refused", answer)
	}
}

func TestRunFailsOnAnAddressItCannotListenOn(t *testing.T) {
	err := run(
		context.Background(),
		settings(t, "not an address"),
		noAudio{},
		slog.New(slog.NewTextHandler(io.Discard, nil)),
	)
	if err == nil {
		t.Error("expected an error")
	}
}
