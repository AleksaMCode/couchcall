// Package config reads the transcriber's settings from environment variables.
package config

import (
	"errors"
	"strings"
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
		Addr:      get("TRANSCRIBER_ADDR", ":8080"),
		Secret:    get("TRANSCRIBER_SECRET", ""),
		MediaRoot: get("TRANSCRIBER_MEDIA_ROOT", "/data"),
		WorkDir:   get("TRANSCRIBER_WORK_DIR", ""),
	}

	if cfg.Secret == "" {
		problems = append(problems, "TRANSCRIBER_SECRET is not set")
	}
	if !strings.Contains(cfg.Addr, ":") {
		problems = append(problems, "TRANSCRIBER_ADDR must be an address to listen on, such as :8080")
	}

	if len(problems) > 0 {
		return Config{}, errors.New(strings.Join(problems, "; "))
	}
	return cfg, nil
}
