// The MCP server lets an LLM client do what the bot does in the chat. It is
// reached over HTTP on the local network, asks the n8n workflows, and gives
// their answers back to the client. It never contacts the relay, and nothing
// it does is written to a Telegram chat.
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/AleksaMCode/couchcall/mcp/internal/config"
	"github.com/AleksaMCode/couchcall/mcp/internal/server"
	"github.com/AleksaMCode/couchcall/shared/forward"
)

// A list of a large library takes n8n a while: for the latest shows it asks
// Sonarr about each show. A request for a show that is new to Sonarr waits
// until Sonarr has read its episodes.
const askTimeout = 3 * time.Minute

// Starting a job and reading the jobs are both answered quickly.
const jobTimeout = 30 * time.Second

// How long the calls at work get to finish when the server is told to stop:
// two tries of the longest call, and the wait between them. compose.yaml
// gives the container a little longer before it is killed.
const stopTimeout = 2*askTimeout + 15*time.Second

// A call is a small JSON body. One that takes longer than this to arrive is
// cut off, so nobody can hold a connection open with half a request.
const readTimeout = 30 * time.Second

func main() {
	log := slog.New(slog.NewTextHandler(os.Stdout, nil))

	cfg, err := config.Load(os.Getenv)
	if err != nil {
		log.Error("invalid configuration", "error", err)
		os.Exit(1)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	if err := run(ctx, cfg, log); err != nil {
		log.Error("mcp server stopped", "error", err)
		os.Exit(1)
	}
	log.Info("mcp server stopped")
}

// newHTTPServer returns the HTTP server. The whole request, its body
// included, must arrive within read. The answer has no deadline: n8n may take
// minutes over it.
func newHTTPServer(addr string, handler http.Handler, read time.Duration) *http.Server {
	return &http.Server{
		Addr:              addr,
		Handler:           handler,
		ReadHeaderTimeout: min(read, 10*time.Second),
		ReadTimeout:       read,
	}
}

// run serves until ctx is done, then lets the calls at work finish.
func run(ctx context.Context, cfg config.Config, log *slog.Logger) error {
	commands := forward.New(cfg.CommandsWebhookURL, cfg.WebhookSecret)
	commands.HTTP.Timeout = askTimeout
	// A client waits for the answer, so a failed call is tried once more
	// and no longer.
	commands.Attempts = 2

	requests := forward.New(cfg.RequestsWebhookURL, cfg.WebhookSecret)
	requests.HTTP.Timeout = askTimeout
	// Never sent twice: the first try may have started the download.
	requests.Attempts = 1

	// A command about subtitles is answered at once, and never sent twice:
	// the first try may have started the work.
	starter := forward.New(cfg.SubtitleCommandsWebhookURL, cfg.WebhookSecret)
	starter.HTTP.Timeout = jobTimeout
	starter.Attempts = 1

	jobs := forward.New(cfg.JobsWebhookURL, cfg.WebhookSecret)
	jobs.HTTP.Timeout = jobTimeout
	jobs.Attempts = 2

	mcpServer := server.New(server.Options{
		Commands:   commands,
		Requests:   requests,
		Starter:    starter,
		Jobs:       jobs,
		Transcribe: cfg.TranscribeEnabled,
		Log:        log,
	})
	srv := newHTTPServer(cfg.ListenAddr, server.Handler(mcpServer, cfg.Token), readTimeout)

	log.Info("mcp server listening", "addr", cfg.ListenAddr, "path", server.Path)
	return serve(ctx, srv, srv.ListenAndServe, stopTimeout)
}

// serve runs srv with listen until ctx is done. It then takes no new calls
// and gives those at work up to wait to finish. With none at work it returns
// at once.
func serve(ctx context.Context, srv *http.Server, listen func() error, wait time.Duration) error {
	failed := make(chan error, 1)
	go func() { failed <- listen() }()

	select {
	case err := <-failed:
		return err
	case <-ctx.Done():
	}

	shutdown, cancel := context.WithTimeout(context.Background(), wait)
	defer cancel()
	if err := srv.Shutdown(shutdown); err != nil && !errors.Is(err, http.ErrServerClosed) {
		// Cuts off what is still at work.
		_ = srv.Close()
		return fmt.Errorf("calls were still at work after %v: %w", wait, err)
	}
	return nil
}
