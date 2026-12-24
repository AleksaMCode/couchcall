// Package openrouter has speech written down by a model, through the
// speech-to-text endpoint of OpenRouter.
//
// The endpoint has the form of OpenAI's, so a client for another service of
// that form differs in little more than the address.
package openrouter

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/AleksaMCode/couchcall/transcriber/internal/job"
	"github.com/AleksaMCode/couchcall/transcriber/internal/srt"
)

// Endpoint is the address of OpenRouter's speech-to-text endpoint.
const Endpoint = "https://openrouter.ai/api/v1/audio/transcriptions"

// maxAnswer is the most that is read of an answer. A part of some minutes
// is answered in well under a megabyte.
const maxAnswer = 16 << 20

// Client sends sound files to one model.
type Client struct {
	URL   string
	Key   string
	Model string
	HTTP  *http.Client
}

// New returns a Client for OpenRouter. A request may take a minute and a
// half: OpenRouter gives the service behind it a minute, and the file has to
// be sent first.
func New(key, model string) *Client {
	return &Client{URL: Endpoint, Key: key, Model: model, HTTP: &http.Client{Timeout: 90 * time.Second}}
}

// answer is what the endpoint returns for the format "verbose_json".
type answer struct {
	Language string `json:"language"`
	Text     string `json:"text"`
	Segments []struct {
		Start float64 `json:"start"`
		End   float64 `json:"end"`
		Text  string  `json:"text"`
	} `json:"segments"`
}

// failure is what the endpoint returns in place of an answer.
type failure struct {
	Error struct {
		Message string `json:"message"`
	} `json:"error"`
}

// Transcribe sends the file at path and returns what is said in it, with
// the time of each piece. language is the two-letter code of the language
// spoken, or empty to have the model tell it.
//
// A failure that trying again cannot mend, such as a key that is refused or
// a model that does not give times, is a job.ErrPermanent.
func (c *Client) Transcribe(ctx context.Context, path, language string) (job.Transcript, error) {
	body, contentType, err := c.form(path, language)
	if err != nil {
		return job.Transcript{}, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.URL, body)
	if err != nil {
		return job.Transcript{}, fmt.Errorf("build request: %w", err)
	}
	req.Header.Set("Content-Type", contentType)
	req.Header.Set("Authorization", "Bearer "+c.Key)

	resp, err := c.HTTP.Do(req)
	if err != nil {
		return job.Transcript{}, err
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, maxAnswer))
	if err != nil {
		return job.Transcript{}, fmt.Errorf("read the answer: %w", err)
	}
	if resp.StatusCode != http.StatusOK {
		return job.Transcript{}, refusal(resp.StatusCode, raw)
	}

	var got answer
	if err := json.Unmarshal(raw, &got); err != nil {
		return job.Transcript{}, fmt.Errorf("the answer of the model cannot be read: %w", err)
	}
	heard := job.Transcript{Language: language, Segments: make([]srt.Segment, 0, len(got.Segments))}
	if heard.Language == "" {
		heard.Language = languageCode(got.Language)
	}
	timed := false
	for _, segment := range got.Segments {
		timed = timed || strings.TrimSpace(segment.Text) != ""
		heard.Segments = append(heard.Segments, srt.Segment{
			Start: seconds(segment.Start),
			End:   seconds(segment.End),
			Text:  segment.Text,
		})
	}
	// Words without times cannot become subtitles, and must not be lost.
	if !timed && strings.TrimSpace(got.Text) != "" {
		return job.Transcript{}, fmt.Errorf(
			"%w: the model %s wrote what is said, but not when", job.ErrPermanent, c.Model,
		)
	}
	return heard, nil
}

// form writes the request: the file, the model, and the wish for the time
// of each piece, which only the format "verbose_json" has.
func (c *Client) form(path, language string) (body *bytes.Buffer, contentType string, err error) {
	file, err := os.Open(path)
	if err != nil {
		return nil, "", fmt.Errorf("open the sound file: %w", err)
	}
	defer file.Close()

	body = &bytes.Buffer{}
	form := multipart.NewWriter(body)
	fields := [][2]string{
		{"model", c.Model},
		{"response_format", "verbose_json"},
		{"timestamp_granularities[]", "segment"},
	}
	if language != "" {
		fields = append(fields, [2]string{"language", language})
	}
	for _, field := range fields {
		// Writing into a buffer in memory does not fail.
		_ = form.WriteField(field[0], field[1])
	}
	// The endpoint tells the kind of sound from the ending of the name.
	part, _ := form.CreateFormFile("file", filepath.Base(path))
	if _, err := io.Copy(part, file); err != nil {
		return nil, "", fmt.Errorf("read the sound file: %w", err)
	}
	_ = form.Close()
	return body, form.FormDataContentType(), nil
}

// refusal turns an answer that is not a transcript into an error. A status
// that says the request itself is at fault will be the same the next time,
// so it is marked as permanent. Too many requests, and every failure of the
// service or of what is behind it, may pass.
func refusal(status int, raw []byte) error {
	said := strings.TrimSpace(string(raw[:min(len(raw), 300)]))
	var body failure
	if json.Unmarshal(raw, &body) == nil && body.Error.Message != "" {
		said = body.Error.Message
	}
	err := fmt.Errorf("the speech-to-text service answered status %d: %s", status, said)
	if status >= 400 && status < 500 && status != http.StatusTooManyRequests && status != http.StatusRequestTimeout {
		return fmt.Errorf("%w: %w", job.ErrPermanent, err)
	}
	return err
}

func seconds(value float64) time.Duration {
	return time.Duration(value * float64(time.Second))
}

// languageCode returns the two-letter code of a language as the endpoint
// names it: the code itself, or the English name, as the Whisper models
// write it. A name that is not in the list is returned as it is, and the job
// then fails and says what was heard.
func languageCode(name string) string {
	name = strings.ToLower(strings.TrimSpace(name))
	if code, ok := whisperLanguages[name]; ok {
		return code
	}
	return name
}

// whisperLanguages are the European languages the Whisper models know, by
// the names the models give them. Every code is one a job takes.
var whisperLanguages = map[string]string{
	"albanian": "sq", "basque": "eu", "belarusian": "be", "bosnian": "bs", "breton": "br", "bulgarian": "bg",
	"castilian": "es", "catalan": "ca", "croatian": "hr", "czech": "cs", "danish": "da", "dutch": "nl",
	"english": "en", "estonian": "et", "faroese": "fo", "finnish": "fi", "flemish": "nl", "french": "fr",
	"galician": "gl", "german": "de", "greek": "el", "hungarian": "hu", "icelandic": "is", "italian": "it",
	"latin": "la", "latvian": "lv", "letzeburgesch": "lb", "lithuanian": "lt", "luxembourgish": "lb",
	"macedonian": "mk", "maltese": "mt", "moldavian": "ro", "moldovan": "ro", "norwegian": "no", "nynorsk": "nn",
	"occitan": "oc", "polish": "pl", "portuguese": "pt", "romanian": "ro", "russian": "ru", "serbian": "sr",
	"slovak": "sk", "slovenian": "sl", "spanish": "es", "swedish": "sv", "turkish": "tr", "ukrainian": "uk",
	"valencian": "ca", "welsh": "cy", "yiddish": "yi",
}
