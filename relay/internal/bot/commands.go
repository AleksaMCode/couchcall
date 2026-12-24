package bot

import (
	"context"
	"fmt"
	"strconv"
	"strings"
	"unicode"

	"github.com/AleksaMCode/couchcall/relay/internal/forward"
)

// Command is a slash command. The relay answers it itself, or checks it and
// passes it to a workflow in n8n, which then answers.
type Command string

// The known commands. To add one: declare it here, write its function, and
// list it in Handler.commandTable.
const (
	CommandStart      Command = "/start"
	CommandHelp       Command = "/help"
	CommandFilms      Command = "/films"
	CommandTV         Command = "/tv"
	CommandSubtitles  Command = "/subtitles"
	CommandTranslate  Command = "/translate"
	CommandTranscribe Command = "/transcribe"
)

// commandFunc runs a command and returns the reply for the chat. args is the
// text that followed the command, with surrounding space removed.
type commandFunc func(ctx context.Context, in Incoming, args string) string

// commandSpec describes one command.
type commandSpec struct {
	name Command
	// summary is the one-line description shown by /help. Commands with an
	// empty summary work but are not listed.
	summary string
	run     commandFunc
}

// commandTable lists every command, in the order /help shows them.
func (h *Handler) commandTable() []commandSpec {
	transcribe := commandSpec{
		name: CommandTranscribe,
		summary: "make subtitles from the sound of a film or episode in the library with AI, as /transcribe Metropolis, " +
			"or /transcribe Metropolis in German to say which language is spoken",
		run: h.aboutTitle(CommandTranscribe, "which video to make subtitles for, from its sound", false),
	}
	if !h.transcribe {
		// Turned off: not listed, and answered here without asking n8n.
		transcribe.summary = ""
		transcribe.run = func(context.Context, Incoming, string) string { return ReplyTranscribeOff }
	}
	return []commandSpec{
		{name: CommandStart, run: h.help},
		{name: CommandHelp, summary: "show this message", run: h.help},
		{
			name:    CommandFilms,
			summary: "list films, as /films all, /films 20, /films count or /films status",
			run:     h.library(CommandFilms, "films"),
		},
		{
			name:    CommandTV,
			summary: "list TV shows, as /tv all, /tv 20, /tv count or /tv status",
			run:     h.library(CommandTV, "TV shows"),
		},
		{
			name:    CommandSubtitles,
			summary: "download the missing subtitles of a title in the library, as /subtitles Metropolis",
			run:     h.aboutTitle(CommandSubtitles, "whose missing subtitles to download", true),
		},
		{
			name: CommandTranslate,
			summary: "translate the subtitles of a title in the library with AI, as /translate Lantern Keeper S02E03, " +
				"or /translate Metropolis from German to use its German subtitles",
			run: h.aboutTitle(CommandTranslate, "whose subtitles to translate", true),
		},
		transcribe,
	}
}

// help explains how to use the bot and lists the commands.
func (h *Handler) help(_ context.Context, _ Incoming, _ string) string {
	var b strings.Builder
	b.WriteString(ReplyHelp)
	b.WriteString("\n\nCommands:")
	for _, spec := range h.commands {
		if spec.summary == "" {
			continue
		}
		b.WriteString("\n" + string(spec.name) + ": " + spec.summary)
	}
	return b.String()
}

// parseCommand reports whether text is a slash command and splits it into
// the command and its arguments. The command is lower-cased, and a bot name
// suffix such as "/help@couchcall_bot", which Telegram adds in group chats,
// is dropped.
func parseCommand(text string) (cmd Command, args string, ok bool) {
	if !strings.HasPrefix(text, "/") {
		return "", "", false
	}
	name := text
	if i := strings.IndexFunc(text, unicode.IsSpace); i >= 0 {
		name, args = text[:i], strings.TrimSpace(text[i:])
	}
	name, _, _ = strings.Cut(name, "@")
	return Command(strings.ToLower(name)), args, true
}

// library returns the function of a command that lists what is in the library
// or being downloaded. what names the items in the replies. A valid command
// goes to n8n, which sends the list; the relay itself then says nothing.
func (h *Handler) library(name Command, what string) commandFunc {
	return func(ctx context.Context, in Incoming, args string) string {
		action, count, ok := parseLibraryArgs(args)
		if !ok {
			return libraryUsage(name, what)
		}
		cmd := forward.Command{
			ChatID:    in.ChatID,
			MessageID: in.MessageID,
			Name:      strings.TrimPrefix(string(name), "/"),
			Action:    action,
			Count:     count,
		}
		if err := h.cmd.ForwardCommand(ctx, cmd); err != nil {
			h.log.Error("could not forward command", "chat_id", in.ChatID, "command", string(name), "error", err)
			return ReplyUnavailable
		}
		h.log.Info("forwarded command", "chat_id", in.ChatID, "command", string(name), "action", action)
		return ""
	}
}

// parseLibraryArgs reads what follows /films or /tv: "all", "count", "status", or
// how many of the latest items to list. count is 0 unless a number was given.
func parseLibraryArgs(args string) (action string, count int, ok bool) {
	switch args = strings.ToLower(args); args {
	case forward.ActionAll, forward.ActionCount, forward.ActionStatus:
		return args, 0, true
	}
	n, err := strconv.Atoi(args)
	if err != nil || n < 1 {
		return "", 0, false
	}
	return forward.ActionLatest, n, true
}

// aboutTitle returns the function of a command that is about one title in the
// library. what completes the question that answers a command without a title,
// and seasons says whether the command also takes a whole season. n8n works
// out which title is meant and sends the outcome.
func (h *Handler) aboutTitle(name Command, what string, seasons bool) commandFunc {
	usage := fmt.Sprintf("Tell me %[2]s:\n%[1]s Metropolis: a film", name, what)
	if seasons {
		usage += fmt.Sprintf("\n%s Lantern Keeper season 2: a season", name)
	}
	usage += fmt.Sprintf("\n%s Lantern Keeper S02E03: an episode", name)
	return func(ctx context.Context, in Incoming, args string) string {
		if args == "" {
			return usage
		}
		cmd := forward.TitleCommand{
			ChatID:    in.ChatID,
			MessageID: in.MessageID,
			Name:      strings.TrimPrefix(string(name), "/"),
			Text:      args,
		}
		if err := h.title.ForwardTitleCommand(ctx, cmd); err != nil {
			h.log.Error("could not forward command", "chat_id", in.ChatID, "command", string(name), "error", err)
			return ReplyUnavailable
		}
		h.log.Info("forwarded command", "chat_id", in.ChatID, "command", string(name))
		return ReplyAccepted
	}
}

// libraryUsage is the answer to a library command that is incomplete or not
// understood: the forms that work.
func libraryUsage(name Command, what string) string {
	return fmt.Sprintf(`Tell me what to list:
%[1]s all: all %[2]s in the library, A to Z
%[1]s 20: the 20 latest downloaded %[2]s (any number works)
%[1]s count: how many %[2]s are in the library
%[1]s status: %[2]s that are being downloaded now`, name, what)
}
