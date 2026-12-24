// The transcriber makes subtitles from the sound of a video. n8n starts a
// job for a film or episode and asks how far it is; the job cuts the sound
// into parts with ffmpeg, has each part written down by a speech-to-text
// model through OpenRouter, and saves the subtitle file next to the video.
package main

import (
	"context"
	"log/slog"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"syscall"
	"time"

	"github.com/AleksaMCode/couchcall/transcriber/internal/api"
	"github.com/AleksaMCode/couchcall/transcriber/internal/config"
	"github.com/AleksaMCode/couchcall/transcriber/internal/ffmpeg"
	"github.com/AleksaMCode/couchcall/transcriber/internal/job"
	"github.com/AleksaMCode/couchcall/transcriber/internal/openrouter"
)

func main() {
	log := slog.New(slog.NewTextHandler(os.Stdout, nil))

	cfg, err := config.Load(os.Getenv)
	if err != nil {
		log.Error("invalid configuration", "error", err)
		os.Exit(1)
	}
	splitter := ffmpeg.New(cfg.Chunk)
	if _, err := exec.LookPath(splitter.Bin); err != nil {
		log.Error("ffmpeg is not installed", "error", err)
		os.Exit(1)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	if err := run(ctx, cfg, splitter, log); err != nil {
		log.Error("transcriber stopped", "error", err)
		os.Exit(1)
	}
	log.Info("transcriber stopped")
}

// run serves the endpoints until ctx ends, and then waits for the jobs to
// end with it. It returns an error when the address cannot be listened on.
func run(ctx context.Context, cfg config.Config, audio job.Audio, log *slog.Logger) error {
	speech := openrouter.New(cfg.OpenRouterKey, cfg.Model)
	speech.URL = cfg.APIURL

	jobs := job.NewManager(ctx, audio, speech, log, job.DefaultOptions(cfg.MediaRoot, cfg.WorkDir))
	server := &http.Server{
		Addr:              cfg.Addr,
		Handler:           api.New(jobs, cfg.Secret, log),
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       30 * time.Second,
	}

	failed := make(chan error, 1)
	go func() { failed <- server.ListenAndServe() }()
	log.Info("transcriber started", "addr", cfg.Addr, "model", cfg.Model, "media_root", cfg.MediaRoot)

	select {
	case err := <-failed:
		return err
	case <-ctx.Done():
	}

	// The jobs end with the context: a job is not kept over a restart. The
	// wait lets each note how it ended and remove the parts it cut.
	shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := server.Shutdown(shutdown); err != nil {
		log.Error("could not close the connections", "error", err)
	}
	jobs.Wait()
	return nil
}
