// Package config reads the MCP server's settings from environment variables.
package config

import (
	"errors"
	"fmt"
	"net"
	"net/url"
	"strings"
)

// DefaultListenAddr is where the server listens when LISTEN_ADDR is not set.
const DefaultListenAddr = ":8090"

// minTokenLength is the shortest MCP_TOKEN that is accepted. The token is all
// that keeps others on the network from the tools.
const minTokenLength = 16

// Config holds everything the MCP server needs to run.
type Config struct {
	// ListenAddr is the address the server listens on, as host:port.
	ListenAddr string
	// Token is what a client must send as its bearer token.
	Token string
	// RequestsWebhookURL is the n8n webhook that has something downloaded,
	// and CommandsWebhookURL the one that answers the commands that list
	// something. Both check WebhookSecret.
	RequestsWebhookURL string
	CommandsWebhookURL string
	// SubtitleCommandsWebhookURL is the n8n webhook that starts the work on
	// subtitles, and JobsWebhookURL the one that says how far that work is.
	SubtitleCommandsWebhookURL string
	JobsWebhookURL             string
	WebhookSecret              string
	// TranscribeEnabled says whether the tool that makes subtitles from the
	// sound of a video is offered. It needs the transcriber, an optional
	// part of the stack.
	TranscribeEnabled bool
}

// Load reads the configuration through getenv (os.Getenv in production).
// It reports every problem at once so a broken .env can be fixed in one go.
func Load(getenv func(string) string) (Config, error) {
	var problems []string

	cfg := Config{
		ListenAddr:         strings.TrimSpace(getenv("LISTEN_ADDR")),
		Token:              strings.TrimSpace(getenv("MCP_TOKEN")),
		RequestsWebhookURL: strings.TrimSpace(getenv("N8N_WEBHOOK_URL")),
		CommandsWebhookURL: strings.TrimSpace(getenv("N8N_COMMANDS_WEBHOOK_URL")),
		WebhookSecret:      strings.TrimSpace(getenv("N8N_WEBHOOK_SECRET")),

		SubtitleCommandsWebhookURL: strings.TrimSpace(getenv("N8N_SUBTITLE_COMMANDS_WEBHOOK_URL")),
		JobsWebhookURL:             strings.TrimSpace(getenv("N8N_JOBS_WEBHOOK_URL")),
	}

	if cfg.ListenAddr == "" {
		cfg.ListenAddr = DefaultListenAddr
	} else if _, _, err := net.SplitHostPort(cfg.ListenAddr); err != nil {
		problems = append(problems, fmt.Sprintf("LISTEN_ADDR is %q, and must be host:port or :port", cfg.ListenAddr))
	}

	switch {
	case cfg.Token == "":
		problems = append(problems, "MCP_TOKEN is not set")
	case len(cfg.Token) < minTokenLength:
		problems = append(problems, fmt.Sprintf("MCP_TOKEN must have at least %d characters", minTokenLength))
	}

	if cfg.WebhookSecret == "" {
		problems = append(problems, "N8N_WEBHOOK_SECRET is not set")
	}
	for _, hook := range []struct{ name, value string }{
		{"N8N_WEBHOOK_URL", cfg.RequestsWebhookURL},
		{"N8N_COMMANDS_WEBHOOK_URL", cfg.CommandsWebhookURL},
		{"N8N_SUBTITLE_COMMANDS_WEBHOOK_URL", cfg.SubtitleCommandsWebhookURL},
		{"N8N_JOBS_WEBHOOK_URL", cfg.JobsWebhookURL},
	} {
		if hook.value == "" {
			problems = append(problems, hook.name+" is not set")
		} else if !isHTTPURL(hook.value) {
			problems = append(problems, hook.name+" must be an http or https URL")
		}
	}

	switch value := strings.ToLower(strings.TrimSpace(getenv("TRANSCRIBE_ENABLED"))); value {
	case "", "false":
	case "true":
		cfg.TranscribeEnabled = true
	default:
		problems = append(problems, fmt.Sprintf("TRANSCRIBE_ENABLED is %q, and must be true or false", value))
	}

	if len(problems) > 0 {
		return Config{}, errors.New(strings.Join(problems, "; "))
	}
	return cfg, nil
}

func isHTTPURL(raw string) bool {
	u, err := url.Parse(raw)
	return err == nil && u.Host != "" && (u.Scheme == "http" || u.Scheme == "https")
}
