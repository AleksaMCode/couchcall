// Package config reads the relay's settings from environment variables.
package config

import (
	"errors"
	"fmt"
	"net/url"
	"strconv"
	"strings"
)

// Config holds everything the relay needs to run.
type Config struct {
	TelegramToken  string
	AllowedChatIDs []int64
	// WebhookURL receives requests, CommandsWebhookURL the commands that list
	// something, and SubtitlesWebhookURL those about the subtitles of a title.
	// All check the same secret.
	WebhookURL          string
	CommandsWebhookURL  string
	SubtitlesWebhookURL string
	WebhookSecret       string
	// Transcribe turns the /transcribe command on. It is off unless
	// TRANSCRIBE_ENABLED says otherwise: the command needs the transcriber
	// service, and costs money for each video.
	Transcribe bool
}

// Load reads the configuration through getenv (os.Getenv in production).
// It reports every problem at once so a broken .env can be fixed in one go.
func Load(getenv func(string) string) (Config, error) {
	var problems []string

	cfg := Config{
		TelegramToken:       strings.TrimSpace(getenv("TELEGRAM_TOKEN")),
		WebhookURL:          strings.TrimSpace(getenv("N8N_WEBHOOK_URL")),
		CommandsWebhookURL:  strings.TrimSpace(getenv("N8N_COMMANDS_WEBHOOK_URL")),
		SubtitlesWebhookURL: strings.TrimSpace(getenv("N8N_SUBTITLES_WEBHOOK_URL")),
		WebhookSecret:       strings.TrimSpace(getenv("N8N_WEBHOOK_SECRET")),
	}

	if cfg.TelegramToken == "" {
		problems = append(problems, "TELEGRAM_TOKEN is not set")
	}
	if cfg.WebhookSecret == "" {
		problems = append(problems, "N8N_WEBHOOK_SECRET is not set")
	}
	for _, hook := range []struct{ name, value string }{
		{"N8N_WEBHOOK_URL", cfg.WebhookURL},
		{"N8N_COMMANDS_WEBHOOK_URL", cfg.CommandsWebhookURL},
		{"N8N_SUBTITLES_WEBHOOK_URL", cfg.SubtitlesWebhookURL},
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
		cfg.Transcribe = true
	default:
		problems = append(problems, fmt.Sprintf("TRANSCRIBE_ENABLED is %q, and must be true or false", value))
	}

	ids, err := parseChatIDs(getenv("ALLOWED_CHAT_IDS"))
	if err != nil {
		problems = append(problems, err.Error())
	}
	cfg.AllowedChatIDs = ids

	if len(problems) > 0 {
		return Config{}, errors.New(strings.Join(problems, "; "))
	}
	return cfg, nil
}

func isHTTPURL(raw string) bool {
	u, err := url.Parse(raw)
	return err == nil && u.Host != "" && (u.Scheme == "http" || u.Scheme == "https")
}

// parseChatIDs turns "123, -456" into IDs. An empty value is valid and means
// nobody is allowed yet: the relay then only logs the chat IDs it sees, which
// is how the owner finds their own ID during setup.
func parseChatIDs(raw string) ([]int64, error) {
	var ids []int64
	for part := range strings.SplitSeq(raw, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		id, err := strconv.ParseInt(part, 10, 64)
		if err != nil {
			return nil, fmt.Errorf("ALLOWED_CHAT_IDS contains %q, which is not a chat ID", part)
		}
		ids = append(ids, id)
	}
	return ids, nil
}
