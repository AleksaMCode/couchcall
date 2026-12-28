package config

import (
	"strings"
	"testing"
)

func env(values map[string]string) func(string) string {
	return func(key string) string { return values[key] }
}

func valid() map[string]string {
	return map[string]string{
		"MCP_TOKEN":                         "0123456789abcdef",
		"N8N_WEBHOOK_URL":                   "http://n8n:5678/webhook/couchcall-mcp",
		"N8N_SUBTITLE_COMMANDS_WEBHOOK_URL": "http://n8n:5678/webhook/couchcall-subtitle-commands-mcp",
		"N8N_JOBS_WEBHOOK_URL":              "http://n8n:5678/webhook/couchcall-jobs-mcp",
		"N8N_COMMANDS_WEBHOOK_URL":          "http://n8n:5678/webhook/couchcall-commands-mcp",
		"N8N_WEBHOOK_SECRET":                "s3cret",
	}
}

func TestLoadReadsTheSettings(t *testing.T) {
	t.Parallel()
	values := valid()
	values["LISTEN_ADDR"] = " 127.0.0.1:9000 "
	values["MCP_TOKEN"] = " 0123456789abcdef "

	cfg, err := Load(env(values))
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	want := Config{
		ListenAddr:                 "127.0.0.1:9000",
		Token:                      "0123456789abcdef",
		RequestsWebhookURL:         "http://n8n:5678/webhook/couchcall-mcp",
		SubtitleCommandsWebhookURL: "http://n8n:5678/webhook/couchcall-subtitle-commands-mcp",
		JobsWebhookURL:             "http://n8n:5678/webhook/couchcall-jobs-mcp",
		CommandsWebhookURL:         "http://n8n:5678/webhook/couchcall-commands-mcp",
		WebhookSecret:              "s3cret",
	}
	if cfg != want {
		t.Errorf("config = %+v, want %+v", cfg, want)
	}
}

func TestLoadListensOnTheDefaultAddress(t *testing.T) {
	t.Parallel()
	cfg, err := Load(env(valid()))
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	if cfg.ListenAddr != DefaultListenAddr {
		t.Errorf("ListenAddr = %q, want %q", cfg.ListenAddr, DefaultListenAddr)
	}
}

func TestLoadReportsEveryProblemAtOnce(t *testing.T) {
	t.Parallel()
	_, err := Load(env(map[string]string{"LISTEN_ADDR": "8090", "N8N_COMMANDS_WEBHOOK_URL": "n8n:5678"}))
	if err == nil {
		t.Fatal("expected an error")
	}
	for _, want := range []string{
		`LISTEN_ADDR is "8090"`,
		"MCP_TOKEN is not set",
		"N8N_WEBHOOK_SECRET is not set",
		"N8N_WEBHOOK_URL is not set",
		"N8N_COMMANDS_WEBHOOK_URL must be an http or https URL",
		"N8N_SUBTITLE_COMMANDS_WEBHOOK_URL is not set",
		"N8N_JOBS_WEBHOOK_URL is not set",
	} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("error %q does not say %q", err, want)
		}
	}
}

func TestLoadRefusesAShortTokenAndAMissingWebhookURL(t *testing.T) {
	t.Parallel()
	values := valid()
	values["MCP_TOKEN"] = "short"
	values["N8N_COMMANDS_WEBHOOK_URL"] = ""

	_, err := Load(env(values))
	if err == nil {
		t.Fatal("expected an error")
	}
	for _, want := range []string{"MCP_TOKEN must have at least 16 characters", "N8N_COMMANDS_WEBHOOK_URL is not set"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("error %q does not say %q", err, want)
		}
	}
}

func TestLoadReadsWhetherTheTranscriberIsThere(t *testing.T) {
	t.Parallel()
	for value, want := range map[string]bool{"": false, "false": false, "TRUE": true, "true": true} {
		values := valid()
		values["TRANSCRIBE_ENABLED"] = value
		cfg, err := Load(env(values))
		if err != nil {
			t.Fatalf("Load with %q: %v", value, err)
		}
		if cfg.TranscribeEnabled != want {
			t.Errorf("TRANSCRIBE_ENABLED %q: enabled = %v, want %v", value, cfg.TranscribeEnabled, want)
		}
	}

	values := valid()
	values["TRANSCRIBE_ENABLED"] = "yes"
	if _, err := Load(env(values)); err == nil || !strings.Contains(err.Error(), `TRANSCRIBE_ENABLED is "yes"`) {
		t.Errorf("error = %v, want one about TRANSCRIBE_ENABLED", err)
	}
}
