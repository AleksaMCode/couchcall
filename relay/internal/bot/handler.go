// Package bot decides what to do with each Telegram message and connects
// that decision to the Telegram API.
package bot

import (
	"context"
	"log/slog"
	"strings"

	"github.com/AleksaMCode/couchcall/relay/internal/forward"
)

// Replies sent to the chat.
const (
	ReplyAccepted    = "Got it, looking…"
	ReplyUnavailable = "Couchcall is unavailable right now. Try again later."
	ReplyHelp        = "Send me the title of a film, or a TV show with a season, and I'll fetch it. For example: \"get me Metropolis\" or \"Lantern Keeper season 2\"."
	ReplyUnknown     = "I don't know that command. Send /help to see what I can do."
	// ReplyTranscribeOff answers /transcribe while it is turned off.
	ReplyTranscribeOff = "Making subtitles from the sound of a video is turned off. " +
		"To turn it on, set TRANSCRIBE_ENABLED=true in .env and restart the relay."
)

// Incoming is the part of a Telegram message the relay cares about.
type Incoming struct {
	ChatID    int64
	MessageID int
	Text      string
	From      string
}

// Forwarder delivers a message to n8n.
type Forwarder interface {
	Forward(ctx context.Context, msg forward.Message) error
}

// CommandForwarder delivers a command to n8n.
type CommandForwarder interface {
	ForwardCommand(ctx context.Context, cmd forward.Command) error
}

// TitleCommandForwarder delivers a command about one title to n8n.
type TitleCommandForwarder interface {
	ForwardTitleCommand(ctx context.Context, cmd forward.TitleCommand) error
}

// Option changes how a Handler behaves.
type Option func(*Handler)

// WithTranscribe turns the /transcribe command on or off. It is off without
// this option: the command then answers that it is turned off, and /help does
// not list it.
func WithTranscribe(on bool) Option {
	return func(h *Handler) { h.transcribe = on }
}

// Handler applies the allowlist, runs commands, and forwards every other
// accepted message.
type Handler struct {
	allowed map[int64]struct{}
	fwd     Forwarder
	cmd     CommandForwarder
	title   TitleCommandForwarder
	log     *slog.Logger
	// transcribe says whether /transcribe is turned on.
	transcribe bool

	// commands is the command table in display order; byName indexes it.
	commands []commandSpec
	byName   map[Command]commandFunc
}

// NewHandler returns a Handler that accepts messages only from allowedChatIDs.
// Requests go to fwd, the commands that list something go to cmd, and those
// about the subtitles of a title go to title.
func NewHandler(
	allowedChatIDs []int64, fwd Forwarder, cmd CommandForwarder, title TitleCommandForwarder, log *slog.Logger,
	options ...Option,
) *Handler {
	allowed := make(map[int64]struct{}, len(allowedChatIDs))
	for _, id := range allowedChatIDs {
		allowed[id] = struct{}{}
	}
	h := &Handler{allowed: allowed, fwd: fwd, cmd: cmd, title: title, log: log}
	for _, option := range options {
		option(h)
	}
	h.commands = h.commandTable()
	h.byName = make(map[Command]commandFunc, len(h.commands))
	for _, spec := range h.commands {
		h.byName[spec.name] = spec.run
	}
	return h
}

// Handle processes one message and returns the text to send back to the
// chat. An empty string means: send nothing.
func (h *Handler) Handle(ctx context.Context, in Incoming) string {
	if _, ok := h.allowed[in.ChatID]; !ok {
		// Stay silent towards strangers, but log the chat ID: this is how
		// the owner finds the ID to put in ALLOWED_CHAT_IDS.
		h.log.Warn("ignored message from a chat that is not allowed", "chat_id", in.ChatID)
		return ""
	}

	text := strings.TrimSpace(in.Text)
	if text == "" {
		return ""
	}

	// Commands never reach the workflow that handles requests.
	if cmd, args, ok := parseCommand(text); ok {
		run, known := h.byName[cmd]
		if !known {
			return ReplyUnknown
		}
		return run(ctx, in, args)
	}

	msg := forward.Message{ChatID: in.ChatID, MessageID: in.MessageID, Text: text, From: in.From}
	if err := h.fwd.Forward(ctx, msg); err != nil {
		h.log.Error("could not forward message", "chat_id", in.ChatID, "message_id", in.MessageID, "error", err)
		return ReplyUnavailable
	}
	h.log.Info("forwarded message", "chat_id", in.ChatID, "message_id", in.MessageID)
	return ReplyAccepted
}
