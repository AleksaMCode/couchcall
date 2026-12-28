package main

import (
	"bytes"
	"context"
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
