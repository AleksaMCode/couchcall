package config

import (
	"strings"
	"testing"
)

func env(values map[string]string) func(string) string {
	return func(key string) string { return values[key] }
}

func TestLoadUsesTheUsualValues(t *testing.T) {
	cfg, err := Load(env(map[string]string{"TRANSCRIBER_SECRET": " secret "}))
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	want := Config{Addr: ":8080", Secret: "secret", MediaRoot: "/data"}
	if cfg != want {
		t.Errorf("got %+v, want %+v", cfg, want)
	}
}

func TestLoadReadsEverySetting(t *testing.T) {
	cfg, err := Load(env(map[string]string{
		"TRANSCRIBER_ADDR":       "127.0.0.1:9000",
		"TRANSCRIBER_SECRET":     "secret",
		"TRANSCRIBER_MEDIA_ROOT": "/media",
		"TRANSCRIBER_WORK_DIR":   "/work",
	}))
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	want := Config{Addr: "127.0.0.1:9000", Secret: "secret", MediaRoot: "/media", WorkDir: "/work"}
	if cfg != want {
		t.Errorf("got %+v, want %+v", cfg, want)
	}
}

func TestLoadReportsEveryProblem(t *testing.T) {
	_, err := Load(env(map[string]string{"TRANSCRIBER_ADDR": "8080"}))
	if err == nil {
		t.Fatal("expected an error")
	}
	for _, want := range []string{"TRANSCRIBER_SECRET is not set", "TRANSCRIBER_ADDR must be"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("error %q does not mention %s", err, want)
		}
	}
}
