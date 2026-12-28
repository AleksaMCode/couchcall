package main

import (
	"bytes"
	"context"
	"io"
	"log/slog"
	"net"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/AleksaMCode/couchcall/mcp/internal/config"
	"github.com/AleksaMCode/couchcall/mcp/internal/server"
)

func testConfig(addr string) config.Config {
	return config.Config{
		ListenAddr:                 addr,
		Token:                      "0123456789abcdef",
		RequestsWebhookURL:         "http://127.0.0.1:1/webhook",
		SubtitleCommandsWebhookURL: "http://127.0.0.1:1/webhook",
		JobsWebhookURL:             "http://127.0.0.1:1/webhook",
		CommandsWebhookURL:         "http://127.0.0.1:1/webhook",
		WebhookSecret:              "s3cret",
	}
}

// freeAddr returns an address on this machine that nothing listens on.
func freeAddr(t *testing.T) string {
	t.Helper()
	var lc net.ListenConfig
	l, err := lc.Listen(t.Context(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	return l.Addr().String()
}

func TestRunServesUntilItIsToldToStop(t *testing.T) {
	t.Parallel()
	addr := freeAddr(t)
	ctx, cancel := context.WithCancel(t.Context())
	logs := &bytes.Buffer{}
	done := make(chan error, 1)
	go func() { done <- run(ctx, testConfig(addr), slog.New(slog.NewTextHandler(logs, nil))) }()

	// Without a token the server answers 401, which shows that it is up.
	status := 0
	for range 100 {
		req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, "http://"+addr+server.Path, http.NoBody)
		if err != nil {
			t.Fatal(err)
		}
		if resp, err := http.DefaultClient.Do(req); err == nil {
			resp.Body.Close()
			status = resp.StatusCode
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if status != http.StatusUnauthorized {
		t.Errorf("status = %d, want 401", status)
	}

	cancel()
	select {
	case err := <-done:
		if err != nil {
			t.Errorf("run: %v", err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("run did not stop")
	}
}

func TestRunReportsAnAddressItCannotListenOn(t *testing.T) {
	t.Parallel()
	var lc net.ListenConfig
	taken, err := lc.Listen(t.Context(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer taken.Close()

	err = run(t.Context(), testConfig(taken.Addr().String()), slog.New(slog.NewTextHandler(&bytes.Buffer{}, nil)))
	if err == nil || !strings.Contains(err.Error(), "listen") {
		t.Errorf("err = %v, want one about listening", err)
	}
}

// serve runs newHTTPServer with handler on a free address until the test ends.
func serve(t *testing.T, handler http.Handler, read time.Duration) string {
	t.Helper()
	var lc net.ListenConfig
	l, err := lc.Listen(t.Context(), "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	srv := newHTTPServer(l.Addr().String(), handler, read)
	go func() { _ = srv.Serve(l) }()
	t.Cleanup(func() { _ = srv.Close() })
	return l.Addr().String()
}

func TestARequestWhoseBodyDoesNotArriveIsCutOff(t *testing.T) {
	t.Parallel()
	for name, handler := range map[string]http.HandlerFunc{
		// Without the token the call is refused before its body is read.
		"refused": func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusUnauthorized) },
		"read": func(w http.ResponseWriter, r *http.Request) {
			if _, err := io.ReadAll(r.Body); err != nil {
				w.WriteHeader(http.StatusBadRequest)
			}
		},
	} {
		addr := serve(t, handler, 200*time.Millisecond)
		var d net.Dialer
		conn, err := d.DialContext(t.Context(), "tcp", addr)
		if err != nil {
			t.Fatal(err)
		}
		defer conn.Close()
		// Ten bytes are announced and one is sent.
		request := "POST /mcp HTTP/1.1\r\nHost: " + addr + "\r\nContent-Length: 10\r\n\r\n{"
		if _, err := conn.Write([]byte(request)); err != nil {
			t.Fatal(err)
		}

		// The server ends the connection by itself, long before this deadline.
		_ = conn.SetReadDeadline(time.Now().Add(5 * time.Second))
		start := time.Now()
		if _, err := io.ReadAll(conn); err != nil {
			t.Errorf("%s: the connection was still open after %v: %v", name, time.Since(start), err)
		}
	}
}

func TestAnAnswerMayTakeLongerThanTheRequestMayTakeToArrive(t *testing.T) {
	t.Parallel()
	read := 100 * time.Millisecond
	addr := serve(t, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body)
		// n8n takes its time.
		select {
		case <-time.After(5 * read):
			_, _ = io.WriteString(w, "done")
		case <-r.Context().Done():
		}
	}), read)

	req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, "http://"+addr+"/mcp", strings.NewReader(`{}`))
	if err != nil {
		t.Fatal(err)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("the call failed: %v", err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)
	if resp.StatusCode != http.StatusOK || string(body) != "done" {
		t.Errorf("answer = %d %q, want 200 \"done\"", resp.StatusCode, body)
	}
}
