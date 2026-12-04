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
	WebhookURL     string
	WebhookSecret  string
}

// Load reads the configuration through getenv (os.Getenv in production).
// It reports every problem at once so a broken .env can be fixed in one go.
func Load(getenv func(string) string) (Config, error) {
	var problems []string

	cfg := Config{
		TelegramToken: strings.TrimSpace(getenv("TELEGRAM_TOKEN")),
		WebhookURL:    strings.TrimSpace(getenv("N8N_WEBHOOK_URL")),
		WebhookSecret: strings.TrimSpace(getenv("N8N_WEBHOOK_SECRET")),
	}

	if cfg.TelegramToken == "" {
		problems = append(problems, "TELEGRAM_TOKEN is not set")
	}
	if cfg.WebhookSecret == "" {
		problems = append(problems, "N8N_WEBHOOK_SECRET is not set")
	}
	if cfg.WebhookURL == "" {
		problems = append(problems, "N8N_WEBHOOK_URL is not set")
	} else if u, err := url.Parse(cfg.WebhookURL); err != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") {
		problems = append(problems, "N8N_WEBHOOK_URL must be an http or https URL")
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
