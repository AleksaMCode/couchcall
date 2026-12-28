// Package forward delivers chat messages and commands to the n8n webhooks.
package forward

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"time"
)

// SecretHeader carries the shared secret that the n8n Webhook node checks.
const SecretHeader = "X-Couchcall-Secret"

// Message is the JSON body sent to n8n. chat_id and message_id together
// identify one Telegram message, which lets n8n drop a repeated delivery.
type Message struct {
	ChatID    int64  `json:"chat_id"`
	MessageID int    `json:"message_id"`
	Text      string `json:"text"`
	From      string `json:"from"`
}

// The actions of a Command.
const (
	ActionAll    = "all"
	ActionLatest = "latest"
	ActionCount  = "count"
	ActionStatus = "status"
)

// Command is the JSON body sent to the commands workflow. The answer goes to
// ChatID, the chat the command came from.
type Command struct {
	ChatID    int64  `json:"chat_id"`
	MessageID int    `json:"message_id"`
	Name      string `json:"command"`
	Action    string `json:"action"`
	// Count is how many items ActionLatest lists, and 0 for other actions.
	Count int `json:"count"`
}

// TitleCommand is the JSON body sent to the workflow of the commands that are
// about one title, such as /subtitles. The answer goes to ChatID.
type TitleCommand struct {
	ChatID    int64  `json:"chat_id"`
	MessageID int    `json:"message_id"`
	Name      string `json:"command"`
	// Text is what follows the command: the title, in the user's own words.
	Text string `json:"text"`
}

// The media types of a Request.
const (
	MediaMovie = "movie"
	MediaTV    = "tv"
)

// Request is the JSON body sent to the request workflow by a caller that
// knows what it wants, and does not need a model to read a message for it.
// The workflow answers in its response. A field that is nil was not stated.
type Request struct {
	MediaType string `json:"media_type"`
	Title     string `json:"title"`
	Year      *int   `json:"year"`
	Season    *int   `json:"season"`
	Episode   *int   `json:"episode"`
	// Resolution is "1080p" or "2160p".
	Resolution *string `json:"resolution"`
	// Subtitles says whether subtitles are wanted, and Translate whether a
	// missing one may be translated by AI.
	Subtitles *bool `json:"subtitles"`
	Translate *bool `json:"translate"`
}

// requestBody carries a Request the way the request workflow reads it: next
// to the fields of a chat message, which are empty.
type requestBody struct {
	ChatID    int64   `json:"chat_id"`
	MessageID int     `json:"message_id"`
	Text      string  `json:"text"`
	Request   Request `json:"request"`
}

// Title names a film, a season or an episode that is in the library. A field
// that is nil was not stated.
type Title struct {
	Title string `json:"title"`
	// MediaType is MediaMovie or MediaTV, to tell a film and a show of the
	// same name apart.
	MediaType *string `json:"media_type"`
	Year      *int    `json:"year"`
	Season    *int    `json:"season"`
	Episode   *int    `json:"episode"`
	// Language is a two-letter code: the language to translate from, or the
	// one spoken in the video.
	Language *string `json:"language"`
}

// Job is a command about subtitles from a caller that knows which title it
// means, and does not need a model to read it. The workflow answers at once
// and does the work afterwards. What it would tell a chat it notes under ID,
// where AskJobs finds it.
type Job struct {
	ID string
	// Command is the command without the slash, such as "translate".
	Command string
	Title   Title
}

// jobBody carries a Job the way the subtitle commands workflow reads it: next
// to the fields of a chat message, which are empty.
type jobBody struct {
	ChatID    int64  `json:"chat_id"`
	MessageID int    `json:"message_id"`
	Command   string `json:"command"`
	Text      string `json:"text"`
	Job       string `json:"job"`
	Title     Title  `json:"title"`
}

// jobsQuery asks for the job with ID, or for all jobs when it is empty.
type jobsQuery struct {
	ID string `json:"id"`
}

// maxAnswer is the longest answer that is taken. A list of a large library
// is well below it.
const maxAnswer = 8 << 20

// ErrTooLarge means the answer is longer than maxAnswer. Part of an answer is
// of no use, and asking again gives the same, so it is not retried.
var ErrTooLarge = errors.New("the answer of the webhook is too large")

// ErrRejected means n8n answered with a client error (wrong secret, unknown
// webhook path, inactive workflow) or with a redirect. Sending the same
// request again cannot help, so it is not retried.
var ErrRejected = errors.New("webhook rejected the request")

// Client posts messages to one webhook URL.
type Client struct {
	URL    string
	Secret string
	HTTP   *http.Client

	// Attempts is the total number of tries, including the first.
	Attempts int
	// Backoff returns how long to wait after the given failed attempt
	// (1 for the first).
	Backoff func(attempt int) time.Duration
}

// New returns a Client with the defaults used in production: four attempts,
// waiting 1s, 2s and 4s between them, and ten seconds per request.
func New(url, secret string) *Client {
	return &Client{
		URL:    url,
		Secret: secret,
		HTTP: &http.Client{
			Timeout: 10 * time.Second,
			// No redirect is followed: the secret would go along to
			// wherever it points.
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
		Attempts: 4,
		Backoff: func(attempt int) time.Duration {
			return time.Second << (attempt - 1)
		},
	}
}

// Forward posts msg. See send for how failures are handled.
func (c *Client) Forward(ctx context.Context, msg Message) error {
	_, err := c.send(ctx, msg, false)
	return err
}

// ForwardCommand posts cmd. See send for how failures are handled.
func (c *Client) ForwardCommand(ctx context.Context, cmd Command) error {
	_, err := c.send(ctx, cmd, false)
	return err
}

// AskCommand posts cmd to a webhook that answers in its response, and returns
// that answer. See send for how failures are handled.
func (c *Client) AskCommand(ctx context.Context, cmd Command) ([]byte, error) {
	return c.send(ctx, cmd, true)
}

// AskRequest posts req to a webhook that answers in its response, and
// returns that answer. See send for how failures are handled.
func (c *Client) AskRequest(ctx context.Context, req Request) ([]byte, error) {
	return c.send(ctx, requestBody{Request: req}, true)
}

// StartJob posts job. See send for how failures are handled.
func (c *Client) StartJob(ctx context.Context, job Job) error {
	_, err := c.send(ctx, jobBody{Command: job.Command, Job: job.ID, Title: job.Title}, false)
	return err
}

// AskJobs asks a webhook that answers in its response for the job with id,
// or for all jobs when id is empty, and returns that answer.
func (c *Client) AskJobs(ctx context.Context, id string) ([]byte, error) {
	return c.send(ctx, jobsQuery{ID: id}, true)
}

// ForwardTitleCommand posts cmd. See send for how failures are handled.
func (c *Client) ForwardTitleCommand(ctx context.Context, cmd TitleCommand) error {
	_, err := c.send(ctx, cmd, false)
	return err
}

// send posts payload, retrying on network errors and server errors. Every
// attempt sends an identical body, so the receiver can deduplicate.
//
// With answer it returns what the webhook answered, and an answer that is cut
// short or too long is a failure. Without it the status alone decides: the
// webhook has taken the payload, and sending it again would only repeat it.
func (c *Client) send(ctx context.Context, payload any, answer bool) ([]byte, error) {
	body, err := json.Marshal(payload)
	if err != nil {
		return nil, fmt.Errorf("encode payload: %w", err)
	}

	var lastErr error
	for attempt := 1; attempt <= c.Attempts; attempt++ {
		got, err := c.post(ctx, body, answer)
		if err == nil {
			return got, nil
		}
		lastErr = err
		if errors.Is(lastErr, ErrRejected) || errors.Is(lastErr, ErrTooLarge) || ctx.Err() != nil {
			return nil, lastErr
		}
		if attempt == c.Attempts {
			break
		}
		select {
		case <-time.After(c.Backoff(attempt)):
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	return nil, fmt.Errorf("webhook unreachable after %d attempts: %w", c.Attempts, lastErr)
}

func (c *Client) post(ctx context.Context, body []byte, answer bool) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.URL, bytes.NewReader(body))
	if err != nil {
		return nil, fmt.Errorf("build request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set(SecretHeader, c.Secret)

	resp, err := c.HTTP.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	// Reading the body to its end also lets the connection be reused. One
	// byte more than is taken shows that the answer is too long.
	got, err := io.ReadAll(io.LimitReader(resp.Body, maxAnswer+1))

	switch {
	case resp.StatusCode >= 300 && resp.StatusCode < 500:
		return nil, fmt.Errorf("%w: status %d", ErrRejected, resp.StatusCode)
	case resp.StatusCode < 200 || resp.StatusCode >= 300:
		return nil, fmt.Errorf("webhook answered status %d", resp.StatusCode)
	case !answer:
		return nil, nil
	case err != nil:
		return nil, fmt.Errorf("read the answer: %w", err)
	case len(got) > maxAnswer:
		return nil, fmt.Errorf("%w: more than %d bytes", ErrTooLarge, maxAnswer)
	}
	return got, nil
}
