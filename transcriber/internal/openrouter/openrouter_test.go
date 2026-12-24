package openrouter

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/AleksaMCode/couchcall/transcriber/internal/job"
	"github.com/AleksaMCode/couchcall/transcriber/internal/srt"
)

// received is what one request to the stand-in for OpenRouter had in it.
type received struct {
	auth     string
	fields   map[string][]string
	fileName string
	file     string
}

// serve starts a stand-in for OpenRouter that answers with the given status
// and body, and returns a client for it, the path of a sound file to send,
// and what the last request had in it.
func serve(t *testing.T, status int, body string) (*Client, string, *received) {
	t.Helper()
	got := &received{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got.auth = r.Header.Get("Authorization")
		if err := r.ParseMultipartForm(1 << 20); err != nil {
			t.Errorf("the request is not a form: %v", err)
			return
		}
		got.fields = r.MultipartForm.Value
		if files := r.MultipartForm.File["file"]; len(files) == 1 {
			got.fileName = files[0].Filename
			file, _ := files[0].Open()
			sound, _ := io.ReadAll(file)
			got.file = string(sound)
		}
		w.WriteHeader(status)
		_, _ = io.WriteString(w, body)
	}))
	t.Cleanup(srv.Close)

	path := filepath.Join(t.TempDir(), "part-00002.ogg")
	if err := os.WriteFile(path, []byte("sound"), 0o644); err != nil {
		t.Fatal(err)
	}
	client := New("key-123", "openai/whisper-large-v3")
	client.URL = srv.URL
	return client, path, got
}

const heardHello = `{
  "task": "transcribe", "language": "en", "duration": 6.4, "text": "Hello there. Hi, how are you?",
  "segments": [
    {"id": 0, "start": 0.0, "end": 1.2, "text": " Hello there.", "no_speech_prob": 0.01},
    {"id": 1, "start": 1.5, "end": 3.125, "text": " Hi, how are you?"}
  ],
  "usage": {"seconds": 6.4, "cost": 0.000178}
}`

func TestTranscribeSendsTheFileAndAsksForTimes(t *testing.T) {
	client, path, got := serve(t, http.StatusOK, heardHello)

	if _, err := client.Transcribe(context.Background(), path, ""); err != nil {
		t.Fatalf("Transcribe: %v", err)
	}

	if got.auth != "Bearer key-123" {
		t.Errorf("authorization %q", got.auth)
	}
	if got.fileName != "part-00002.ogg" || got.file != "sound" {
		t.Errorf("file %q with %q, want part-00002.ogg with the sound", got.fileName, got.file)
	}
	want := map[string][]string{
		"model":                     {"openai/whisper-large-v3"},
		"response_format":           {"verbose_json"},
		"timestamp_granularities[]": {"segment"},
	}
	for name, values := range want {
		if !slices.Equal(got.fields[name], values) {
			t.Errorf("field %s is %v, want %v", name, got.fields[name], values)
		}
	}
	if _, sent := got.fields["language"]; sent {
		t.Errorf("a language was sent though none was given: %v", got.fields["language"])
	}
}

func TestTranscribeReturnsThePiecesWithTheirTimes(t *testing.T) {
	client, path, _ := serve(t, http.StatusOK, heardHello)

	heard, err := client.Transcribe(context.Background(), path, "")
	if err != nil {
		t.Fatalf("Transcribe: %v", err)
	}
	want := job.Transcript{Language: "en", Segments: []srt.Segment{
		{Start: 0, End: 1200 * time.Millisecond, Text: " Hello there."},
		{Start: 1500 * time.Millisecond, End: 3125 * time.Millisecond, Text: " Hi, how are you?"},
	}}
	if heard.Language != want.Language || !slices.Equal(heard.Segments, want.Segments) {
		t.Errorf("got %+v, want %+v", heard, want)
	}
}

func TestAGivenLanguageIsSentAndKept(t *testing.T) {
	// The model answers with another name for the language than was given.
	client, path, got := serve(t, http.StatusOK, `{"language":"german","segments":[]}`)

	heard, err := client.Transcribe(context.Background(), path, "de")
	if err != nil {
		t.Fatalf("Transcribe: %v", err)
	}
	if !slices.Equal(got.fields["language"], []string{"de"}) {
		t.Errorf("sent language %v, want de", got.fields["language"])
	}
	if heard.Language != "de" || len(heard.Segments) != 0 {
		t.Errorf("got %+v, want de and no pieces", heard)
	}
}

func TestALanguageToldByNameBecomesItsCode(t *testing.T) {
	for told, want := range map[string]string{
		"english": "en", "German": "de", "serbian": "sr", "ja": "ja", "EN": "en",
		// What is not known is passed on, for the job to refuse.
		"klingon": "klingon", "": "",
	} {
		client, path, _ := serve(t, http.StatusOK, `{"language":"`+told+`","segments":[]}`)
		heard, err := client.Transcribe(context.Background(), path, "")
		if err != nil {
			t.Fatalf("%q: %v", told, err)
		}
		if heard.Language != want {
			t.Errorf("%q became %q, want %q", told, heard.Language, want)
		}
	}
}

func TestWordsWithoutTimesAreRefused(t *testing.T) {
	for name, body := range map[string]string{
		"no pieces":    `{"language":"en","text":"Hello"}`,
		"empty pieces": `{"language":"en","text":"Hello","segments":[]}`,
		"blank pieces": `{"language":"en","text":"Hello","segments":[{"start":0,"end":1,"text":" "}]}`,
	} {
		client, path, _ := serve(t, http.StatusOK, body)
		_, err := client.Transcribe(context.Background(), path, "")
		if !errors.Is(err, job.ErrPermanent) || !strings.Contains(err.Error(), "but not when") {
			t.Errorf("%s: got %v, want a permanent failure", name, err)
		}
	}

	// Silence is an answer: no words, no pieces.
	for name, body := range map[string]string{
		"nothing":    `{"language":"en","text":"","segments":[]}`,
		"only space": `{"language":"en","text":" \n"}`,
	} {
		client, path, _ := serve(t, http.StatusOK, body)
		heard, err := client.Transcribe(context.Background(), path, "")
		if err != nil || len(heard.Segments) != 0 {
			t.Errorf("%s: got %+v and %v, want no pieces and no error", name, heard, err)
		}
	}
}

func TestEveryLanguageOfWhisperHasACodeAJobTakes(t *testing.T) {
	for name, value := range whisperLanguages {
		if name != strings.ToLower(name) || !job.IsLanguageCode(value) {
			t.Errorf("%q: %q is not a code a job takes", name, value)
		}
	}
}

func TestALanguageThatIsNotInTheListIsLeftAsHeard(t *testing.T) {
	for heard, usable := range map[string]bool{
		// The list has the European languages only. Another one is taken
		// when the service tells its code, and refused when it tells a name.
		"ja": true, "japanese": false, "hawaiian": false, "haw": false, "klingon": false,
	} {
		got := languageCode(heard)
		if got != heard {
			t.Errorf("%q became %q", heard, got)
		}
		if job.IsLanguageCode(got) != usable {
			t.Errorf("%q: taken by a job: %t, want %t", heard, !usable, usable)
		}
	}
}

func TestARefusalSaysWhatTheServiceSaid(t *testing.T) {
	client, path, _ := serve(t, http.StatusPaymentRequired,
		`{"error":{"code":402,"message":"Insufficient credits. Add more."},"user_id":null}`)

	_, err := client.Transcribe(context.Background(), path, "")

	if err == nil || !strings.Contains(err.Error(), "status 402: Insufficient credits. Add more.") {
		t.Errorf("got %v", err)
	}
}

func TestOnlyWhatMayPassIsWorthAnotherTry(t *testing.T) {
	for status, permanent := range map[int]bool{
		http.StatusBadRequest:            true,
		http.StatusUnauthorized:          true,
		http.StatusPaymentRequired:       true,
		http.StatusForbidden:             true,
		http.StatusNotFound:              true,
		http.StatusRequestEntityTooLarge: true,
		http.StatusRequestTimeout:        false,
		http.StatusTooManyRequests:       false,
		http.StatusInternalServerError:   false,
		http.StatusBadGateway:            false,
		http.StatusServiceUnavailable:    false,
		http.StatusGatewayTimeout:        false,
		524:                              false,
		529:                              false,
	} {
		client, path, _ := serve(t, status, "<html>no JSON here</html>")
		_, err := client.Transcribe(context.Background(), path, "")
		if err == nil || !strings.Contains(err.Error(), "no JSON here") {
			t.Errorf("status %d: got %v, want an error with the body", status, err)
		}
		if got := errors.Is(err, job.ErrPermanent); got != permanent {
			t.Errorf("status %d: permanent is %v, want %v", status, got, permanent)
		}
	}
}

func TestAnAnswerThatIsNoTranscriptFails(t *testing.T) {
	client, path, _ := serve(t, http.StatusOK, "Hello there.")
	_, err := client.Transcribe(context.Background(), path, "")
	if err == nil || !strings.Contains(err.Error(), "cannot be read") {
		t.Errorf("got %v", err)
	}
	if errors.Is(err, job.ErrPermanent) {
		t.Error("an answer that was cut off may be whole the next time")
	}
}

func TestASoundFileThatIsMissingFails(t *testing.T) {
	client, path, got := serve(t, http.StatusOK, heardHello)
	_, err := client.Transcribe(context.Background(), path+".gone", "")
	if err == nil || !strings.Contains(err.Error(), "open the sound file") {
		t.Errorf("got %v", err)
	}
	// A folder can be opened, and not read.
	_, err = client.Transcribe(context.Background(), filepath.Dir(path), "")
	if err == nil || !strings.Contains(err.Error(), "the sound file") {
		t.Errorf("got %v", err)
	}
	if got.fields != nil {
		t.Error("a request was sent without a file")
	}
}

func TestAServiceThatCannotBeReachedFails(t *testing.T) {
	client, path, _ := serve(t, http.StatusOK, heardHello)

	client.URL = "http://127.0.0.1:1"
	if _, err := client.Transcribe(context.Background(), path, ""); err == nil {
		t.Error("expected an error for an address nothing listens on")
	}
	client.URL = "://not an address"
	if _, err := client.Transcribe(
		context.Background(),
		path,
		"",
	); err == nil ||
		!strings.Contains(err.Error(), "build request") {
		t.Errorf("got %v", err)
	}
}

func TestAnAnswerThatBreaksOffFails(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		// More is promised than is sent.
		w.Header().Set("Content-Length", "1000")
		_, _ = io.WriteString(w, `{"language":`)
	}))
	defer srv.Close()
	path := filepath.Join(t.TempDir(), "part.ogg")
	if err := os.WriteFile(path, []byte("sound"), 0o644); err != nil {
		t.Fatal(err)
	}
	client := New("key", "model")
	client.URL = srv.URL

	_, err := client.Transcribe(context.Background(), path, "")
	if err == nil || !strings.Contains(err.Error(), "read the answer") {
		t.Errorf("got %v", err)
	}
}

func TestStoppingTheServiceEndsARequest(t *testing.T) {
	client, path, _ := serve(t, http.StatusOK, heardHello)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := client.Transcribe(ctx, path, ""); !errors.Is(err, context.Canceled) {
		t.Errorf("got %v, want context.Canceled", err)
	}
}

func TestNewPointsAtOpenRouter(t *testing.T) {
	client := New("key", "openai/whisper-large-v3")
	if client.URL != Endpoint || client.Key != "key" || client.Model != "openai/whisper-large-v3" {
		t.Errorf("got %+v", client)
	}
	if client.HTTP.Timeout != 90*time.Second {
		t.Errorf("timeout %s, want 90s", client.HTTP.Timeout)
	}
}
