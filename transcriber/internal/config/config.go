// Package config reads the transcriber's settings from environment variables.
package config

import (
	"errors"
	"fmt"
	"net"
	"net/url"
	"strconv"
	"strings"
	"time"
)

// usualAPI is the speech-to-text endpoint of OpenRouter.
const usualAPI = "https://openrouter.ai/api/v1/audio/transcriptions"

// The shortest and the longest part the sound may be cut into. A shorter
// part cuts more sentences in two; a longer one may take the service behind
// OpenRouter more than the minute it is given.
// They are counted in seconds, as the setting is.
const (
	minChunkSeconds = 30
	maxChunkSeconds = 1200
)

// Config holds everything the transcriber needs to run.
type Config struct {
	// Addr is the address the service listens on.
	Addr string
	// Secret is the shared secret a request about a job must carry.
	Secret string
	// MediaRoot is the folder the videos are in, as the service sees it.
	MediaRoot string
	// WorkDir is where the sound of a video is kept while it is worked on.
	// Empty means the temporary folder of the system.
	WorkDir string
	// APIURL is the address of the speech-to-text endpoint. Another service
	// with an endpoint of the same form, such as a Whisper server of one's
	// own, can take the place of OpenRouter.
	APIURL string
	// OpenRouterKey is the API key sent to that endpoint.
	OpenRouterKey string
	// Model is the speech-to-text model, as OpenRouter names it.
	Model string
	// Chunk is how long each part is that the sound is cut into.
	Chunk time.Duration
}

// Load reads the configuration through getenv (os.Getenv in production).
// It reports every problem at once so a broken .env can be fixed in one go.
func Load(getenv func(string) string) (Config, error) {
	var problems []string

	get := func(name, usual string) string {
		if value := strings.TrimSpace(getenv(name)); value != "" {
			return value
		}
		return usual
	}
	cfg := Config{
		Addr:          get("TRANSCRIBER_ADDR", ":8080"),
		Secret:        get("TRANSCRIBER_SECRET", ""),
		MediaRoot:     get("TRANSCRIBER_MEDIA_ROOT", "/data"),
		WorkDir:       get("TRANSCRIBER_WORK_DIR", ""),
		APIURL:        get("TRANSCRIBE_API_URL", usualAPI),
		OpenRouterKey: get("OPENROUTER_API_KEY", ""),
		Model:         get("TRANSCRIBE_MODEL", "openai/whisper-large-v3"),
	}

	if cfg.Secret == "" {
		problems = append(problems, "TRANSCRIBER_SECRET is not set")
	}
	if cfg.OpenRouterKey == "" {
		problems = append(problems, "OPENROUTER_API_KEY is not set")
	}
	if !listenable(cfg.Addr) {
		problems = append(problems, "TRANSCRIBER_ADDR must be an address to listen on, such as :8080")
	}

	if address, err := url.Parse(cfg.APIURL); err != nil || address.Host == "" ||
		(address.Scheme != "http" && address.Scheme != "https") {
		problems = append(problems, "TRANSCRIBE_API_URL must be an http or https URL")
	}

	// The number is checked as it was written. As a time.Duration it counts
	// nanoseconds, and a huge number would wrap around into the range.
	seconds, err := strconv.Atoi(get("TRANSCRIBE_CHUNK_SECONDS", "300"))
	if err != nil || seconds < minChunkSeconds || seconds > maxChunkSeconds {
		problems = append(problems, fmt.Sprintf(
			"TRANSCRIBE_CHUNK_SECONDS must be a number from %d to %d", minChunkSeconds, maxChunkSeconds,
		))
	} else {
		cfg.Chunk = time.Duration(seconds) * time.Second
	}

	if len(problems) > 0 {
		return Config{}, errors.New(strings.Join(problems, "; "))
	}
	return cfg, nil
}

// listenable reports whether addr is a host, which may be empty, and a port
// number.
func listenable(addr string) bool {
	host, port, err := net.SplitHostPort(addr)
	if err != nil || strings.ContainsAny(host, "/ ") {
		return false
	}
	number, err := strconv.Atoi(port)
	return err == nil && number >= 0 && number <= 65535
}
