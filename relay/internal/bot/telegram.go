package bot

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	tele "gopkg.in/telebot.v4"
)

// pollTimeout is how long Telegram holds one getUpdates request open while
// there is nothing to deliver. A message arriving in that window is returned
// at once, so delivery is immediate without frequent requests.
const pollTimeout = 30 * time.Second

// Run connects to Telegram with long polling and passes every text message
// to h until ctx is cancelled. All connections are outbound.
func Run(ctx context.Context, token string, h *Handler, log *slog.Logger) error {
	return run(ctx, tele.DefaultApiURL, token, h, log)
}

// run is Run with the address of the Telegram API as an argument, so that the
// tests can put a server of their own in Telegram's place.
func run(ctx context.Context, apiURL, token string, h *Handler, log *slog.Logger) error {
	b, err := tele.NewBot(tele.Settings{
		URL:    apiURL,
		Token:  token,
		Poller: newBackoffPoller(ctx, pollTimeout, []string{"message"}, log),
		OnError: func(err error, _ tele.Context) {
			log.Error("telegram error", "error", err)
		},
	})
	if err != nil {
		return fmt.Errorf("connect to Telegram: %w", err)
	}

	// Telegram refuses long polling while a webhook is registered for the
	// token. Removing a webhook that does not exist is harmless.
	if err := b.RemoveWebhook(); err != nil {
		return fmt.Errorf("remove webhook: %w", err)
	}

	b.Handle(tele.OnText, func(c tele.Context) error {
		m := c.Message()
		if m == nil || m.Chat == nil {
			return nil
		}
		reply := h.Handle(ctx, Incoming{
			ChatID:    m.Chat.ID,
			MessageID: m.ID,
			Text:      m.Text,
			From:      senderName(m.Sender),
		})
		if reply == "" {
			return nil
		}
		return c.Send(reply)
	})

	go func() {
		<-ctx.Done()
		b.Stop()
	}()

	log.Info("relay started", "bot", b.Me.Username)
	b.Start()
	return nil
}

func senderName(u *tele.User) string {
	switch {
	case u == nil:
		return ""
	case u.FirstName != "":
		return u.FirstName
	default:
		return u.Username
	}
}
