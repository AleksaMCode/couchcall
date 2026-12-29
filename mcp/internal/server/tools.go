// Package server is the MCP server: the tools an LLM client can call, and
// the HTTP handler that serves them.
//
// A tool does what a command of the bot does in the chat. It asks n8n, which
// answers in the response of its webhook, and gives that answer to the client.
// Work on subtitles takes long: its tools start a job and come back, and
// another tool says how far a job is.
// Nothing a tool does is written to a Telegram chat.
package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"time"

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

// CommandAsker asks n8n a command and returns what it answered.
type CommandAsker interface {
	AskCommand(ctx context.Context, cmd forward.Command) ([]byte, error)
}

// RequestAsker asks n8n to download something and returns what it answered.
type RequestAsker interface {
	AskRequest(ctx context.Context, req forward.Request) ([]byte, error)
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
	Count *int   `json:"count,omitempty" jsonschema:"with show 'latest': how many to list, 1 or more. 10 when left out"`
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

// The values of RequestInput.Kind.
const (
	kindFilm = "film"
	kindShow = "show"
)

// RequestInput is what the tool that starts a download takes.
type RequestInput struct {
	Kind       string `json:"kind"                 jsonschema:"'film' for a film, 'show' for a season or an episode of a TV show"`
	Title      string `json:"title"                jsonschema:"the title as it is listed on TMDB or TVDB, without the year, the season or the episode"`
	Year       *int   `json:"year,omitempty"       jsonschema:"the year of release, to tell titles of the same name apart"`
	Season     *int   `json:"season,omitempty"     jsonschema:"for a show: the number of the season. A show needs one, and only one season can be requested at a time"`
	Episode    *int   `json:"episode,omitempty"    jsonschema:"for a show: the number of one episode of the season. The whole season when left out"`
	Resolution string `json:"resolution,omitempty" jsonschema:"'2160p' for 4K. '1080p' when left out"`
	Subtitles  *bool  `json:"subtitles,omitempty"  jsonschema:"false when no subtitles are wanted, true when they are asked for. Leave out when nothing was said about them"`
	Translate  *bool  `json:"translate,omitempty"  jsonschema:"true when a missing subtitle is to be translated by AI, false when it must not be. Leave out when nothing was said about it: nothing is translated then, unless the server is set to translate every subtitle"`
}

// defaultLatest is how many items show 'latest' lists when no count is given.
const defaultLatest = 10

// Options is what New needs. The tools ask n8n: the ones that list something
// through Commands, the one that starts a download through Requests, and the
// ones about subtitles through Starter and Jobs.
type Options struct {
	Commands CommandAsker
	Requests RequestAsker
	Starter  JobStarter
	Jobs     JobAsker
	// Transcribe says whether the tool that makes subtitles from the sound
	// of a video is offered.
	Transcribe bool
	Log        *slog.Logger

	// StartWait is how long a tool that starts a job waits for n8n to say
	// what it did, and StartPoll how often it asks. Both have defaults.
	StartWait time.Duration
	StartPoll time.Duration
	// Now is the clock. time.Now when nil.
	Now func() time.Time
}

// New returns the MCP server with its tools.
func New(o Options) *mcp.Server {
	s := mcp.NewServer(&mcp.Implementation{Name: Name, Title: "Couchcall", Version: Version}, &mcp.ServerOptions{
		Instructions: "Couchcall manages the films and TV shows of a home media server. " +
			"Use these tools to see what is in the library and what is being downloaded, " +
			"and to have a film, a season or an episode downloaded. " +
			"For what is in the library, they also look for subtitles, translate them, " +
			"or make them from the sound of the video. That work runs as a job: job_status says how far it is. " +
			"An answer can name a command of the chat bot: /subtitles is find_subtitles, " +
			"/translate is translate_subtitles and /transcribe is transcribe.",
	})
	t := newTools(o)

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
	mcp.AddTool(s, &mcp.Tool{
		Name:  "request_download",
		Title: "Download a film or show",
		Description: "Has one film, or one season or one episode of a TV show, added to the library and searched for. " +
			"The answer says whether it was added, or why not: it is in the library already, was requested " +
			"a short while ago, was not found, or there is too little free space. " +
			"The download itself takes a while; list_downloads shows how far it is.",
		// It adds to the library and changes nothing that is there. A second
		// request for the same thing is refused for a while.
		Annotations: &mcp.ToolAnnotations{DestructiveHint: &closed, IdempotentHint: true},
	}, t.request)
	t.addJobTools(s, o.Transcribe)
	return s
}

type tools struct {
	commands  CommandAsker
	requests  RequestAsker
	starter   JobStarter
	jobs      JobAsker
	log       *slog.Logger
	startWait time.Duration
	startPoll time.Duration
	now       func() time.Time
}

func newTools(o Options) *tools {
	t := &tools{
		commands: o.Commands, requests: o.Requests, starter: o.Starter, jobs: o.Jobs, log: o.Log,
		startWait: o.StartWait, startPoll: o.StartPoll, now: o.Now,
	}
	if t.startWait == 0 {
		t.startWait = defaultStartWait
	}
	if t.startPoll == 0 {
		t.startPoll = defaultStartPoll
	}
	if t.now == nil {
		t.now = time.Now
	}
	return t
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
			cmd.Action, cmd.Count = forward.ActionLatest, defaultLatest
			// Only a count that was left out gets the default: a 0 is refused.
			if in.Count != nil {
				cmd.Count = *in.Count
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

	// Both are asked at the same time, so the call takes no longer than one
	// of them: the server waits that long for a call when it is stopped.
	parts := make([]string, len(names))
	errs := make([]error, len(names))
	var wg sync.WaitGroup
	for i, name := range names {
		wg.Go(func() {
			parts[i], errs[i] = t.ask(ctx, forward.Command{Name: string(name), Action: forward.ActionStatus})
		})
	}
	wg.Wait()
	// One failure fails the call. Both fail the same way when n8n is away,
	// so the first is the one that is told.
	for _, err := range errs {
		if err != nil {
			return nil, nil, err
		}
	}
	return textResult(strings.Join(parts, "\n\n")), nil, nil
}

// request has a film, a season or an episode downloaded. The rules of a
// request are those of the workflow, which says what it did or why not.
func (t *tools) request(
	ctx context.Context,
	_ *mcp.CallToolRequest,
	in RequestInput,
) (*mcp.CallToolResult, any, error) {
	req := forward.Request{
		Title:     strings.TrimSpace(in.Title),
		Year:      in.Year,
		Season:    in.Season,
		Episode:   in.Episode,
		Subtitles: in.Subtitles,
		Translate: in.Translate,
	}
	switch strings.ToLower(strings.TrimSpace(in.Kind)) {
	case kindFilm:
		req.MediaType = forward.MediaMovie
	case kindShow:
		req.MediaType = forward.MediaTV
	default:
		return nil, nil, fmt.Errorf("kind is %q, and must be 'film' or 'show'", in.Kind)
	}
	if req.Title == "" {
		return nil, nil, errors.New("title must not be empty")
	}
	switch resolution := strings.ToLower(strings.TrimSpace(in.Resolution)); resolution {
	case "":
	case "1080p", "2160p":
		req.Resolution = &resolution
	default:
		return nil, nil, fmt.Errorf("resolution is %q, and must be '1080p' or '2160p'", in.Resolution)
	}

	raw, err := t.requests.AskRequest(ctx, req)
	if err != nil {
		t.log.Error("could not ask n8n", "request", req.Title, "error", err)
		return nil, nil, errUnavailable
	}
	var a requestAnswer
	if err := json.Unmarshal(raw, &a); err != nil || !a.OK || a.Text == "" {
		t.log.Error("n8n gave an answer that is not understood", "request", req.Title, "error", err)
		return nil, nil, errUnavailable
	}
	t.log.Info("answered", "request", req.Title, "media_type", req.MediaType, "added", a.Added)
	return textResult(a.Text), nil, nil
}

// requestAnswer is what the request workflow answers: what it would tell the
// chat, and whether something was added.
type requestAnswer struct {
	OK    bool   `json:"ok"`
	Added bool   `json:"added"`
	Text  string `json:"text"`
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
		if errors.Is(err, forward.ErrTooLarge) {
			return "", errors.New("the list is too long to give back. Ask for the latest ones or for the count instead")
		}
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
