package bot

import (
	"context"
	"strings"
	"unicode"
)

// Command is a slash command that the relay answers itself. Commands are
// never forwarded to n8n.
type Command string

// The known commands. To add one: declare it here, write its function, and
// list it in Handler.commandTable.
const (
	CommandStart Command = "/start"
	CommandHelp  Command = "/help"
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
	return []commandSpec{
		{name: CommandStart, run: h.help},
		{name: CommandHelp, summary: "show this message", run: h.help},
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
