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

// ErrRejected means n8n answered with a client error (wrong secret, unknown
// webhook path, inactive workflow). Sending the same request again cannot
// help, so it is not retried.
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
		URL:      url,
		Secret:   secret,
		HTTP:     &http.Client{Timeout: 10 * time.Second},
		Attempts: 4,
		Backoff: func(attempt int) time.Duration {
			return time.Second << (attempt - 1)
		},
	}
}

// Forward posts msg. See send for how failures are handled.
func (c *Client) Forward(ctx context.Context, msg Message) error {
	return c.send(ctx, msg)
}

// ForwardCommand posts cmd. See send for how failures are handled.
func (c *Client) ForwardCommand(ctx context.Context, cmd Command) error {
	return c.send(ctx, cmd)
}

// ForwardTitleCommand posts cmd. See send for how failures are handled.
func (c *Client) ForwardTitleCommand(ctx context.Context, cmd TitleCommand) error {
	return c.send(ctx, cmd)
}

// send posts payload, retrying on network errors and server errors. Every
// attempt sends an identical body, so the receiver can deduplicate.
func (c *Client) send(ctx context.Context, payload any) error {
	body, err := json.Marshal(payload)
	if err != nil {
		return fmt.Errorf("encode payload: %w", err)
	}

	var lastErr error
	for attempt := 1; attempt <= c.Attempts; attempt++ {
		lastErr = c.post(ctx, body)
		if lastErr == nil {
			return nil
		}
		if errors.Is(lastErr, ErrRejected) || ctx.Err() != nil {
			return lastErr
		}
		if attempt == c.Attempts {
			break
		}
		select {
		case <-time.After(c.Backoff(attempt)):
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	return fmt.Errorf("webhook unreachable after %d attempts: %w", c.Attempts, lastErr)
}

func (c *Client) post(ctx context.Context, body []byte) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.URL, bytes.NewReader(body))
	if err != nil {
		return fmt.Errorf("build request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set(SecretHeader, c.Secret)

	resp, err := c.HTTP.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	// Drain the body so the connection can be reused.
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 64<<10))

	switch {
	case resp.StatusCode >= 200 && resp.StatusCode < 300:
		return nil
	case resp.StatusCode >= 400 && resp.StatusCode < 500:
		return fmt.Errorf("%w: status %d", ErrRejected, resp.StatusCode)
	default:
		return fmt.Errorf("webhook answered status %d", resp.StatusCode)
	}
}
