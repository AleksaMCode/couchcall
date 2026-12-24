package config

import (
	"reflect"
	"strings"
	"testing"
)

func env(values map[string]string) func(string) string {
	return func(key string) string { return values[key] }
}

func valid() map[string]string {
	return map[string]string{
		"TELEGRAM_TOKEN":            "token",
		"ALLOWED_CHAT_IDS":          "123, -456",
		"N8N_WEBHOOK_URL":           "http://n8n:5678/webhook/couchcall",
		"N8N_COMMANDS_WEBHOOK_URL":  "http://n8n:5678/webhook/couchcall-commands",
		"N8N_SUBTITLES_WEBHOOK_URL": "http://n8n:5678/webhook/couchcall-subtitle-commands",
		"N8N_WEBHOOK_SECRET":        "secret",
	}
}

func TestLoadValid(t *testing.T) {
	cfg, err := Load(env(valid()))
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	want := Config{
		TelegramToken:       "token",
		AllowedChatIDs:      []int64{123, -456},
		WebhookURL:          "http://n8n:5678/webhook/couchcall",
		CommandsWebhookURL:  "http://n8n:5678/webhook/couchcall-commands",
		SubtitlesWebhookURL: "http://n8n:5678/webhook/couchcall-subtitle-commands",
		WebhookSecret:       "secret",
	}
	if !reflect.DeepEqual(cfg, want) {
		t.Errorf("got %+v, want %+v", cfg, want)
	}
}

func TestLoadTurnsTranscribeOnOnlyWhenTold(t *testing.T) {
	for value, want := range map[string]bool{"": false, "false": false, " FALSE ": false, "true": true, " True ": true} {
		values := valid()
		values["TRANSCRIBE_ENABLED"] = value
		cfg, err := Load(env(values))
		if err != nil || cfg.Transcribe != want {
			t.Errorf("%q: got %t and %v, want %t", value, cfg.Transcribe, err, want)
		}
	}
	for _, value := range []string{"yes", "1", "on"} {
		values := valid()
		values["TRANSCRIBE_ENABLED"] = value
		if _, err := Load(env(values)); err == nil || !strings.Contains(err.Error(), "must be true or false") {
			t.Errorf("%q: got %v, want it refused", value, err)
		}
	}
}

func TestLoadEmptyAllowlistIsValid(t *testing.T) {
	values := valid()
	values["ALLOWED_CHAT_IDS"] = ""
	cfg, err := Load(env(values))
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if len(cfg.AllowedChatIDs) != 0 {
		t.Errorf("got %v, want no chat IDs", cfg.AllowedChatIDs)
	}
}

func TestLoadReportsEveryProblem(t *testing.T) {
	_, err := Load(env(map[string]string{"ALLOWED_CHAT_IDS": "abc"}))
	if err == nil {
		t.Fatal("expected an error")
	}
	for _, want := range []string{
		"TELEGRAM_TOKEN", "N8N_WEBHOOK_URL is", "N8N_COMMANDS_WEBHOOK_URL is",
		"N8N_SUBTITLES_WEBHOOK_URL is", "N8N_WEBHOOK_SECRET", `"abc"`,
	} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("error %q does not mention %s", err, want)
		}
	}
}

func TestLoadRejectsBadURL(t *testing.T) {
	for _, bad := range []string{"n8n:5678/webhook", "ftp://n8n/webhook", "http://"} {
		for _, name := range []string{"N8N_WEBHOOK_URL", "N8N_COMMANDS_WEBHOOK_URL", "N8N_SUBTITLES_WEBHOOK_URL"} {
			values := valid()
			values[name] = bad
			if _, err := Load(env(values)); err == nil {
				t.Errorf("%s: URL %q was accepted", name, bad)
			}
		}
	}
}
