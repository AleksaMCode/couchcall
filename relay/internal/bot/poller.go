package bot

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"strconv"
	"time"

	tele "gopkg.in/telebot.v4"
)

// Waiting times after a failed poll. The first retry comes after
// minPollBackoff; every further failure doubles the wait up to maxPollBackoff.
const (
	minPollBackoff = time.Second
	maxPollBackoff = 30 * time.Second
)

// fetchFunc asks Telegram for the updates that follow offset.
type fetchFunc func(b *tele.Bot, offset int) ([]tele.Update, error)

// backoffPoller is a long poller that waits after a failed request.
//
// telebot's own LongPoller retries a failed getUpdates call at once, with no
// delay, so a network outage turns into a tight loop of requests. This poller
// waits between failed attempts instead. A successful poll is followed by the
// next one immediately, so message delivery is not slowed down.
type backoffPoller struct {
	// ctx is cancelled when the relay shuts down.
	ctx context.Context
	log *slog.Logger

	fetch      fetchFunc
	after      func(time.Duration) <-chan time.Time
	minBackoff time.Duration
	maxBackoff time.Duration

	lastUpdateID int
}

func newBackoffPoller(ctx context.Context, timeout time.Duration, allowed []string, log *slog.Logger) *backoffPoller {
	return &backoffPoller{
		ctx:        ctx,
		log:        log,
		fetch:      telegramFetch(timeout, allowed),
		after:      time.After,
		minBackoff: minPollBackoff,
		maxBackoff: maxPollBackoff,
	}
}

// Poll implements tele.Poller. It returns when stop is closed or the context
// is cancelled, including while it is waiting to retry.
func (p *backoffPoller) Poll(b *tele.Bot, dest chan tele.Update, stop chan struct{}) {
	var backoff time.Duration // zero while polling works

	for {
		select {
		case <-stop:
			return
		case <-p.ctx.Done():
			return
		default:
		}

		updates, err := p.fetch(b, p.lastUpdateID+1)
		if err != nil {
			// Shutting down cancels the open request, which is not a failure.
			if p.ctx.Err() != nil {
				return
			}

			backoff = min(max(backoff*2, p.minBackoff), p.maxBackoff)
			p.log.Warn("could not poll Telegram", "error", err, "retry_in", backoff.String())

			select {
			case <-p.after(backoff):
				continue
			case <-stop:
				return
			case <-p.ctx.Done():
				return
			}
		}

		if backoff > 0 {
			p.log.Info("polling Telegram works again")
			backoff = 0
		}

		for _, update := range updates {
			select {
			case dest <- update:
				p.lastUpdateID = update.ID
			case <-stop:
				return
			}
		}
	}
}

// telegramFetch returns a fetchFunc that calls getUpdates and holds each
// request open for timeout while there is nothing to deliver.
func telegramFetch(timeout time.Duration, allowed []string) fetchFunc {
	allowedJSON, _ := json.Marshal(allowed) // a []string always encodes

	return func(b *tele.Bot, offset int) ([]tele.Update, error) {
		data, err := b.Raw("getUpdates", map[string]string{
			"offset":          strconv.Itoa(offset),
			"timeout":         strconv.Itoa(int(timeout / time.Second)),
			"allowed_updates": string(allowedJSON),
		})
		if err != nil {
			return nil, err
		}

		var resp struct {
			Result []tele.Update `json:"result"`
		}
		if err := json.Unmarshal(data, &resp); err != nil {
			return nil, fmt.Errorf("decode getUpdates response: %w", err)
		}
		return resp.Result, nil
	}
}
