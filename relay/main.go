// The relay receives Telegram messages by long polling and forwards them to
// an n8n webhook on the local network. It exists because n8n's own Telegram
// trigger needs a public webhook, and this server is not reachable from the
// internet.
package main

import (
	"context"
	"log/slog"
	"os"
	"os/signal"
	"syscall"

	"github.com/AleksaMCode/couchcall/relay/internal/bot"
	"github.com/AleksaMCode/couchcall/relay/internal/config"
	"github.com/AleksaMCode/couchcall/relay/internal/forward"
)

func main() {
	log := slog.New(slog.NewTextHandler(os.Stdout, nil))

	cfg, err := config.Load(os.Getenv)
	if err != nil {
		log.Error("invalid configuration", "error", err)
		os.Exit(1)
	}
	if len(cfg.AllowedChatIDs) == 0 {
		log.Warn(
			"ALLOWED_CHAT_IDS is empty: every message is ignored",
			"hint", "send the bot a message and copy the chat_id logged below into .env",
		)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	handler := bot.NewHandler(
		cfg.AllowedChatIDs,
		forward.New(cfg.WebhookURL, cfg.WebhookSecret),
		forward.New(cfg.CommandsWebhookURL, cfg.WebhookSecret),
		forward.New(cfg.SubtitlesWebhookURL, cfg.WebhookSecret),
		log,
		bot.WithTranscribe(cfg.Transcribe),
	)
	if err := bot.Run(ctx, cfg.TelegramToken, handler, log); err != nil {
		log.Error("relay stopped", "error", err)
		os.Exit(1)
	}
	log.Info("relay stopped")
}
