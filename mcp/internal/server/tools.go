// Package server is the MCP server: the tools an LLM client can call, and
// the HTTP handler that serves them.
//
// A tool does what a command of the bot does in the chat. It asks n8n, which
// answers in the response of its webhook, and gives that answer to the client.
// Nothing a tool does is written to a Telegram chat.
package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strings"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/AleksaMCode/couchcall/shared/command"
	"github.com/AleksaMCode/couchcall/shared/forward"
)

// Name and Version are what the server tells a client about itself.
const (
	Name    = "couchcall"
	Version = "0.1.0" // TODO Update this version.
)

// errUnavailable is what a client is told when n8n could not be asked. The
// cause is logged, not sent: it can name addresses inside the server.
//
//nolint:staticcheck // The client reads it as a sentence of its own.
var errUnavailable = errors.New(
	"Couchcall is unavailable right now: its workflow in n8n could not be reached. Try again later.",
)

// Asker asks n8n a command and returns what it answered.
type Asker interface {
	AskCommand(ctx context.Context, cmd forward.Command) ([]byte, error)
}

// The values of ListInput.Show.
const (
	showAll    = "all"
	showLatest = "latest"
	showCount  = "count"
)

// ListInput is what the tools that list the library take.
type ListInput struct {
	Show  string `json:"show,omitempty"  jsonschema:"what to list: 'all' (the default) for everything from A to Z, 'latest' for the ones that arrived last, 'count' for only how many there are"`
	Count int    `json:"count,omitempty" jsonschema:"with show 'latest': how many to list. 10 when left out"`
}

// The values of DownloadsInput.Kind.
const (
	kindFilms = "films"
	kindShows = "shows"
)

// DownloadsInput is what the tool that lists the active downloads takes.
type DownloadsInput struct {
	Kind string `json:"kind,omitempty" jsonschema:"'films' or 'shows' to list only those. Both when left out"`
}

// defaultLatest is how many items show 'latest' lists when no count is given.
const defaultLatest = 10

// New returns the MCP server with its tools. They ask n8n through commands.
func New(commands Asker, log *slog.Logger) *mcp.Server {
	s := mcp.NewServer(&mcp.Implementation{Name: Name, Title: "Couchcall", Version: Version}, &mcp.ServerOptions{
		Instructions: "Couchcall manages the films and TV shows of a home media server. " +
			"Use these tools to see what is in the library and what is being downloaded.",
	})
	t := &tools{commands: commands, log: log}

	closed := false
	readOnly := &mcp.ToolAnnotations{ReadOnlyHint: true, OpenWorldHint: &closed}

	mcp.AddTool(s, &mcp.Tool{
		Name:        "list_films",
		Title:       "List films",
		Description: "Lists the films in the library, the ones that arrived last, or how many there are.",
		Annotations: readOnly,
	}, t.list(command.Films))
	mcp.AddTool(s, &mcp.Tool{
		Name:        "list_shows",
		Title:       "List TV shows",
		Description: "Lists the TV shows in the library, the ones that got an episode last, or how many there are.",
		Annotations: readOnly,
	}, t.list(command.TV))
	mcp.AddTool(s, &mcp.Tool{
		Name:  "list_downloads",
		Title: "List active downloads",
		Description: "Lists the films and TV episodes that are being downloaded now, " +
			"each with how far it is and about how long it still takes.",
		Annotations: readOnly,
	}, t.downloads)
	return s
}

type tools struct {
	commands Asker
	log      *slog.Logger
}

// list returns the tool that lists the library of films or of TV shows.
func (t *tools) list(name command.Name) mcp.ToolHandlerFor[ListInput, any] {
	return func(ctx context.Context, _ *mcp.CallToolRequest, in ListInput) (*mcp.CallToolResult, any, error) {
		cmd := forward.Command{Name: string(name)}
		switch strings.ToLower(strings.TrimSpace(in.Show)) {
		case "", showAll:
			cmd.Action = forward.ActionAll
		case showCount:
			cmd.Action = forward.ActionCount
		case showLatest:
			cmd.Action, cmd.Count = forward.ActionLatest, in.Count
			if in.Count == 0 {
				cmd.Count = defaultLatest
			}
			if cmd.Count < 1 {
				return nil, nil, errors.New("count must be 1 or more")
			}
		default:
			return nil, nil, fmt.Errorf("show is %q, and must be 'all', 'latest' or 'count'", in.Show)
		}

		text, err := t.ask(ctx, cmd)
		if err != nil {
			return nil, nil, err
		}
		return textResult(text), nil, nil
	}
}

// downloads lists what is being downloaded: films, shows, or both.
func (t *tools) downloads(
	ctx context.Context, _ *mcp.CallToolRequest, in DownloadsInput,
) (*mcp.CallToolResult, any, error) {
	var names []command.Name
	switch strings.ToLower(strings.TrimSpace(in.Kind)) {
	case "":
		names = []command.Name{command.Films, command.TV}
	case kindFilms:
		names = []command.Name{command.Films}
	case kindShows:
		names = []command.Name{command.TV}
	default:
		return nil, nil, fmt.Errorf("kind is %q, and must be 'films' or 'shows'", in.Kind)
	}

	parts := make([]string, 0, len(names))
	for _, name := range names {
		text, err := t.ask(ctx, forward.Command{Name: string(name), Action: forward.ActionStatus})
		if err != nil {
			return nil, nil, err
		}
		parts = append(parts, text)
	}
	return textResult(strings.Join(parts, "\n\n")), nil, nil
}

// answer is what the commands workflow answers: a list, or what went wrong.
type answer struct {
	OK bool `json:"ok"`
	// Text says what went wrong when OK is false.
	Text string `json:"text"`
	// Title is the heading of the list, Empty what to say when it has no
	// lines, and Lines its lines.
	Title string   `json:"title"`
	Empty string   `json:"empty"`
	Lines []string `json:"lines"`
}

// ask sends cmd to n8n and returns its answer as text for the client. An
// error it returns is worded for the client.
func (t *tools) ask(ctx context.Context, cmd forward.Command) (string, error) {
	raw, err := t.commands.AskCommand(ctx, cmd)
	if err != nil {
		t.log.Error("could not ask n8n", "command", cmd.Name, "action", cmd.Action, "error", err)
		return "", errUnavailable
	}
	var a answer
	if err := json.Unmarshal(raw, &a); err != nil {
		t.log.Error(
			"n8n gave an answer that is not understood",
			"command",
			cmd.Name,
			"action",
			cmd.Action,
			"error",
			err,
		)
		return "", errUnavailable
	}
	if !a.OK {
		t.log.Warn("the workflow could not answer", "command", cmd.Name, "action", cmd.Action, "reason", a.Text)
		if a.Text == "" {
			return "", errUnavailable
		}
		return "", errors.New(a.Text)
	}
	t.log.Info("answered", "command", cmd.Name, "action", cmd.Action, "lines", len(a.Lines))
	return a.text(), nil
}

// text writes the list for the client: the heading, then one line for each
// item. A line that starts with an empty one is a note, and gets no bullet.
func (a answer) text() string {
	if len(a.Lines) == 0 {
		return a.Empty
	}
	var b strings.Builder
	b.WriteString(a.Title)
	b.WriteString("\n")
	for _, line := range a.Lines {
		if note, ok := strings.CutPrefix(line, "\n"); ok {
			b.WriteString("\n\n" + note)
			continue
		}
		b.WriteString("\n- " + line)
	}
	return b.String()
}

func textResult(text string) *mcp.CallToolResult {
	return &mcp.CallToolResult{Content: []mcp.Content{&mcp.TextContent{Text: text}}}
}
