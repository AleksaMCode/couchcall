package config

import (
	"strings"
	"testing"
	"time"
)

func env(values map[string]string) func(string) string {
	return func(key string) string { return values[key] }
}

func valid() map[string]string {
	return map[string]string{"TRANSCRIBER_SECRET": " secret ", "OPENROUTER_API_KEY": "key"}
}

func TestLoadUsesTheUsualValues(t *testing.T) {
	cfg, err := Load(env(valid()))
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	want := Config{
		Addr:          ":8080",
		Secret:        "secret",
		MediaRoot:     "/data",
		APIURL:        "https://openrouter.ai/api/v1/audio/transcriptions",
		OpenRouterKey: "key",
		Model:         "openai/whisper-large-v3",
		Chunk:         5 * time.Minute,
	}
	if cfg != want {
		t.Errorf("got %+v, want %+v", cfg, want)
	}
}

func TestLoadReadsEverySetting(t *testing.T) {
	cfg, err := Load(env(map[string]string{
		"TRANSCRIBER_ADDR":         "127.0.0.1:9000",
		"TRANSCRIBER_SECRET":       "secret",
		"TRANSCRIBER_MEDIA_ROOT":   "/media",
		"TRANSCRIBER_WORK_DIR":     "/work",
		"OPENROUTER_API_KEY":       "key",
		"TRANSCRIBE_API_URL":       "http://whisper:9000/v1/audio/transcriptions",
		"TRANSCRIBE_MODEL":         "openai/whisper-1",
		"TRANSCRIBE_CHUNK_SECONDS": "120",
	}))
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	want := Config{
		Addr:          "127.0.0.1:9000",
		Secret:        "secret",
		MediaRoot:     "/media",
		WorkDir:       "/work",
		APIURL:        "http://whisper:9000/v1/audio/transcriptions",
		OpenRouterKey: "key",
		Model:         "openai/whisper-1",
		Chunk:         2 * time.Minute,
	}
	if cfg != want {
		t.Errorf("got %+v, want %+v", cfg, want)
	}
}

func TestLoadReportsEveryProblem(t *testing.T) {
	_, err := Load(env(map[string]string{
		"TRANSCRIBER_ADDR": "8080", "TRANSCRIBE_CHUNK_SECONDS": "soon", "TRANSCRIBE_API_URL": "openrouter.ai",
	}))
	if err == nil {
		t.Fatal("expected an error")
	}
	for _, want := range []string{
		"TRANSCRIBER_SECRET is not set", "OPENROUTER_API_KEY is not set", "TRANSCRIBER_ADDR must be",
		"TRANSCRIBE_CHUNK_SECONDS must be a number from 30 to 1200", "TRANSCRIBE_API_URL must be",
	} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("error %q does not mention %s", err, want)
		}
	}
}

func TestLoadRejectsAnAddressThatIsNone(t *testing.T) {
	for _, bad := range []string{"whisper:9000/v1", "ftp://whisper/v1", "http://", "://x"} {
		values := valid()
		values["TRANSCRIBE_API_URL"] = bad
		if _, err := Load(env(values)); err == nil {
			t.Errorf("address %q was accepted", bad)
		}
	}
}

func TestLoadKeepsThePartsWithinWhatWorks(t *testing.T) {
	for seconds, ok := range map[string]bool{
		"30": true, "1200": true, "29": false, "1201": false, "-300": false, "5m": false, "0": false,
		// As nanoseconds these wrap around to a time within the range: about
		// 30 seconds, and exactly 300.
		"18446744104": false, "18446744374": false, "-18446743774": false,
		// Too large for a number at all.
		"99999999999999999999": false,
	} {
		values := valid()
		values["TRANSCRIBE_CHUNK_SECONDS"] = seconds
		cfg, err := Load(env(values))
		if (err == nil) != ok {
			t.Errorf("%s seconds: got %v", seconds, err)
		}
		if want, _ := time.ParseDuration(seconds + "s"); ok && cfg.Chunk != want {
			t.Errorf("%s seconds: parts of %s", seconds, cfg.Chunk)
		}
	}
}

func TestLoadTakesOnlyAHostAndAPortToListenOn(t *testing.T) {
	for addr, ok := range map[string]bool{
		":8080": true, "127.0.0.1:9000": true, "localhost:8080": true, "[::1]:8080": true, ":0": true,
		"8080": false, "http://localhost:8080": false, "localhost:": false, "localhost:http": false,
		":99999": false, ":-1": false, "::1:8080": false, "local host:8080": false, "a/b:8080": false,
	} {
		values := valid()
		values["TRANSCRIBER_ADDR"] = addr
		if _, err := Load(env(values)); (err == nil) != ok {
			t.Errorf("%s: got %v", addr, err)
		}
	}
}
