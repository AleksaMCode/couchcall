package bot

import (
	"bytes"
	"context"
	"errors"
	"io"
	"log/slog"
	"strings"
	"testing"

	"github.com/AleksaMCode/couchcall/relay/internal/forward"
)

type fakeForwarder struct {
	got      []forward.Message
	commands []forward.Command
	titles   []forward.TitleCommand
	err      error
}

func (f *fakeForwarder) Forward(_ context.Context, msg forward.Message) error {
	f.got = append(f.got, msg)
	return f.err
}

func (f *fakeForwarder) ForwardCommand(_ context.Context, cmd forward.Command) error {
	f.commands = append(f.commands, cmd)
	return f.err
}

func (f *fakeForwarder) ForwardTitleCommand(_ context.Context, cmd forward.TitleCommand) error {
	f.titles = append(f.titles, cmd)
	return f.err
}

func newHandler(fwd *fakeForwarder) (*Handler, *bytes.Buffer) {
	var logs bytes.Buffer
	log := slog.New(slog.NewTextHandler(&logs, nil))
	return NewHandler([]int64{100}, fwd, fwd, fwd, log, WithTranscribe(true)), &logs
}

func TestTranscribeIsOffUnlessTurnedOn(t *testing.T) {
	fwd := &fakeForwarder{}
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	for name, h := range map[string]*Handler{
		"not said":   NewHandler([]int64{100}, fwd, fwd, fwd, log),
		"turned off": NewHandler([]int64{100}, fwd, fwd, fwd, log, WithTranscribe(false)),
	} {
		for _, text := range []string{"/transcribe Metropolis", "/transcribe", "/Transcribe@couchcall_bot x"} {
			if reply := h.Handle(context.Background(), Incoming{ChatID: 100, Text: text}); reply != ReplyTranscribeOff {
				t.Errorf("%s, %s: reply = %q, want %q", name, text, reply, ReplyTranscribeOff)
			}
		}
		if help := h.Handle(
			context.Background(),
			Incoming{ChatID: 100, Text: "/help"},
		); strings.Contains(
			help,
			"/transcribe",
		) {
			t.Errorf("%s: /help lists the command: %q", name, help)
		}
		// The other commands about a title are not affected.
		if reply := h.Handle(
			context.Background(),
			Incoming{ChatID: 100, Text: "/translate Metropolis"},
		); reply != ReplyAccepted {
			t.Errorf("%s: /translate answers %q", name, reply)
		}
	}
	if len(fwd.titles) != 2 {
		t.Errorf("forwarded %+v, want only the two /translate commands", fwd.titles)
	}

	on, _ := newHandler(&fakeForwarder{})
	if help := on.Handle(
		context.Background(),
		Incoming{ChatID: 100, Text: "/help"},
	); !strings.Contains(
		help,
		"\n/transcribe: ",
	) {
		t.Errorf("turned on: /help does not list the command: %q", help)
	}
}

func TestHandleForwardsAllowedMessage(t *testing.T) {
	fwd := &fakeForwarder{}
	h, _ := newHandler(fwd)

	reply := h.Handle(
		context.Background(),
		Incoming{ChatID: 100, MessageID: 7, Text: "  get me Saltmarsh  ", From: "AM"},
	)

	if reply != ReplyAccepted {
		t.Errorf("reply = %q, want %q", reply, ReplyAccepted)
	}
	want := forward.Message{ChatID: 100, MessageID: 7, Text: "get me Saltmarsh", From: "AM"}
	if len(fwd.got) != 1 || fwd.got[0] != want {
		t.Errorf("forwarded %+v, want one message %+v", fwd.got, want)
	}
}

func TestHandleIgnoresOtherChatsAndLogsTheID(t *testing.T) {
	fwd := &fakeForwarder{}
	h, logs := newHandler(fwd)

	reply := h.Handle(context.Background(), Incoming{ChatID: 999, MessageID: 1, Text: "get me Saltmarsh"})

	if reply != "" {
		t.Errorf("reply = %q, want silence", reply)
	}
	if len(fwd.got) != 0 {
		t.Errorf("forwarded %+v, want nothing", fwd.got)
	}
	if !strings.Contains(logs.String(), "chat_id=999") {
		t.Errorf("log does not name the chat ID: %s", logs.String())
	}
}

func TestHandleWithEmptyAllowlistIgnoresEveryone(t *testing.T) {
	fwd := &fakeForwarder{}
	h := NewHandler(nil, fwd, fwd, fwd, slog.New(slog.NewTextHandler(&bytes.Buffer{}, nil)))

	if reply := h.Handle(context.Background(), Incoming{ChatID: 100, Text: "hello"}); reply != "" {
		t.Errorf("reply = %q, want silence", reply)
	}
	if len(fwd.got) != 0 {
		t.Errorf("forwarded %+v, want nothing", fwd.got)
	}
}

func TestHandleReportsWhenForwardingFails(t *testing.T) {
	h, _ := newHandler(&fakeForwarder{err: errors.New("n8n is down")})

	if reply := h.Handle(
		context.Background(),
		Incoming{ChatID: 100, Text: "get me Saltmarsh"},
	); reply != ReplyUnavailable {
		t.Errorf("reply = %q, want %q", reply, ReplyUnavailable)
	}
}

func TestHandleAnswersHelpWithoutForwarding(t *testing.T) {
	for _, text := range []string{"/start", "/help", "/HELP", "/help@couchcall_bot", "/help please"} {
		fwd := &fakeForwarder{}
		h, _ := newHandler(fwd)

		reply := h.Handle(context.Background(), Incoming{ChatID: 100, Text: text})

		if !strings.HasPrefix(reply, ReplyHelp) {
			t.Errorf("%s: reply = %q, want the help text", text, reply)
		}
		if !strings.Contains(reply, "/help: show this message") {
			t.Errorf("%s: reply does not list the /help command: %q", text, reply)
		}
		if strings.Contains(reply, "/start") {
			t.Errorf("%s: reply lists /start, which has no summary: %q", text, reply)
		}
		if len(fwd.got) != 0 {
			t.Errorf("%s: forwarded %+v, want nothing", text, fwd.got)
		}
	}
}

func TestHandleRejectsUnknownCommandWithoutForwarding(t *testing.T) {
	fwd := &fakeForwarder{}
	h, _ := newHandler(fwd)

	if reply := h.Handle(context.Background(), Incoming{ChatID: 100, Text: "/nope now"}); reply != ReplyUnknown {
		t.Errorf("reply = %q, want %q", reply, ReplyUnknown)
	}
	if len(fwd.got) != 0 {
		t.Errorf("forwarded %+v, want nothing", fwd.got)
	}
}

func TestEveryCommandHasAFunction(t *testing.T) {
	h, _ := newHandler(&fakeForwarder{})
	seen := map[Command]bool{}
	for _, spec := range h.commands {
		if spec.run == nil {
			t.Errorf("%s has no function", spec.name)
		}
		if seen[spec.name] {
			t.Errorf("%s is listed twice", spec.name)
		}
		seen[spec.name] = true
		if spec.name != Command(strings.ToLower(string(spec.name))) || !strings.HasPrefix(string(spec.name), "/") {
			t.Errorf("%s must be lower case and start with a slash", spec.name)
		}
	}
}

func TestParseCommand(t *testing.T) {
	tests := []struct {
		text     string
		wantCmd  Command
		wantArgs string
		wantOK   bool
	}{
		{"get me Saltmarsh", "", "", false},
		{"Saltmarsh / Part Two", "", "", false},
		{"/help", CommandHelp, "", true},
		{"/Start", CommandStart, "", true},
		{"/help@couchcall_bot", CommandHelp, "", true},
		{"/status  Saltmarsh Part Two ", "/status", "Saltmarsh Part Two", true},
		{"/status@couchcall_bot\nSaltmarsh", "/status", "Saltmarsh", true},
	}
	for _, tt := range tests {
		cmd, args, ok := parseCommand(tt.text)
		if cmd != tt.wantCmd || args != tt.wantArgs || ok != tt.wantOK {
			t.Errorf("parseCommand(%q) = (%q, %q, %v), want (%q, %q, %v)",
				tt.text, cmd, args, ok, tt.wantCmd, tt.wantArgs, tt.wantOK)
		}
	}
}

func TestHandleIgnoresBlankText(t *testing.T) {
	fwd := &fakeForwarder{}
	h, _ := newHandler(fwd)

	if reply := h.Handle(context.Background(), Incoming{ChatID: 100, Text: "   "}); reply != "" {
		t.Errorf("reply = %q, want silence", reply)
	}
	if len(fwd.got) != 0 {
		t.Errorf("forwarded %+v, want nothing", fwd.got)
	}
}

func TestLibraryCommandsAreForwarded(t *testing.T) {
	tests := []struct {
		text string
		want forward.Command
	}{
		{"/films all", forward.Command{Name: "films", Action: "all"}},
		{"/films 20", forward.Command{Name: "films", Action: "latest", Count: 20}},
		{"/films count", forward.Command{Name: "films", Action: "count"}},
		{"/films status", forward.Command{Name: "films", Action: "status"}},
		{"/tv all", forward.Command{Name: "tv", Action: "all"}},
		{"/tv 1", forward.Command{Name: "tv", Action: "latest", Count: 1}},
		{"/tv Count", forward.Command{Name: "tv", Action: "count"}},
		{"/TV@couchcall_bot  Status ", forward.Command{Name: "tv", Action: "status"}},
	}
	for _, tt := range tests {
		fwd := &fakeForwarder{}
		h, _ := newHandler(fwd)

		// n8n sends the list, so the relay itself stays silent.
		if reply := h.Handle(context.Background(), Incoming{ChatID: 100, MessageID: 7, Text: tt.text}); reply != "" {
			t.Errorf("%s: reply = %q, want silence", tt.text, reply)
		}
		tt.want.ChatID, tt.want.MessageID = 100, 7
		if len(fwd.commands) != 1 || fwd.commands[0] != tt.want {
			t.Errorf("%s: forwarded %+v, want %+v", tt.text, fwd.commands, tt.want)
		}
		if len(fwd.got) != 0 {
			t.Errorf("%s: forwarded as a request: %+v", tt.text, fwd.got)
		}
	}
}

func TestLibraryCommandsExplainTheirForms(t *testing.T) {
	for _, name := range []string{"/films", "/tv"} {
		for _, args := range []string{"", " 0", " -3", " 2.5", " abc", " all now", " 99999999999999999999"} {
			fwd := &fakeForwarder{}
			h, _ := newHandler(fwd)

			reply := h.Handle(context.Background(), Incoming{ChatID: 100, Text: name + args})

			for _, form := range []string{name + " all:", name + " 20:", name + " count:", name + " status:"} {
				if !strings.Contains(reply, form) {
					t.Errorf("%s%s: reply %q does not name %q", name, args, reply, form)
				}
			}
			if len(fwd.commands)+len(fwd.got) != 0 {
				t.Errorf("%s%s: was forwarded", name, args)
			}
		}
	}
}

func TestLibraryCommandsFromOtherChatsAreIgnored(t *testing.T) {
	fwd := &fakeForwarder{}
	h, _ := newHandler(fwd)

	if reply := h.Handle(context.Background(), Incoming{ChatID: 999, Text: "/films all"}); reply != "" {
		t.Errorf("reply = %q, want silence", reply)
	}
	if len(fwd.commands) != 0 {
		t.Errorf("forwarded %+v, want nothing", fwd.commands)
	}
}

func TestLibraryCommandReportsWhenForwardingFails(t *testing.T) {
	h, _ := newHandler(&fakeForwarder{err: errors.New("n8n is down")})

	if reply := h.Handle(context.Background(), Incoming{ChatID: 100, Text: "/tv all"}); reply != ReplyUnavailable {
		t.Errorf("reply = %q, want %q", reply, ReplyUnavailable)
	}
}

func TestTitleCommandsAreForwarded(t *testing.T) {
	for text, want := range map[string]forward.TitleCommand{
		"/subtitles  Metropolis ":                        {Name: "subtitles", Text: "Metropolis"},
		"/Translate@couchcall_bot Lantern Keeper S02E03": {Name: "translate", Text: "Lantern Keeper S02E03"},
		"/transcribe Metropolis in German":               {Name: "transcribe", Text: "Metropolis in German"},
	} {
		fwd := &fakeForwarder{}
		h, _ := newHandler(fwd)

		reply := h.Handle(context.Background(), Incoming{ChatID: 100, MessageID: 7, Text: text})
		if reply != ReplyAccepted {
			t.Errorf("%s: reply = %q, want %q", text, reply, ReplyAccepted)
		}
		want.ChatID, want.MessageID = 100, 7
		if len(fwd.titles) != 1 || fwd.titles[0] != want {
			t.Errorf("%s: forwarded %+v, want %+v", text, fwd.titles, want)
		}
		if len(fwd.got)+len(fwd.commands) != 0 {
			t.Errorf("%s: was also forwarded as something else", text)
		}
	}
}

func TestTitleCommandsNeedATitle(t *testing.T) {
	for name, seasons := range map[string]bool{"/subtitles": true, "/translate": true, "/transcribe": false} {
		fwd := &fakeForwarder{}
		h, _ := newHandler(fwd)

		reply := h.Handle(context.Background(), Incoming{ChatID: 100, Text: name + "  "})
		if !strings.Contains(reply, name+" Metropolis:") || !strings.Contains(reply, name+" Lantern Keeper S02E03:") {
			t.Errorf("%s: reply %q does not show an example", name, reply)
		}
		// Only a command that takes a whole season shows one.
		if strings.Contains(reply, "season 2") != seasons {
			t.Errorf("%s: reply %q, want a season shown: %t", name, reply, seasons)
		}
		if len(fwd.titles) != 0 {
			t.Errorf("%s: was forwarded", name)
		}
	}
}

func TestTitleCommandReportsWhenForwardingFails(t *testing.T) {
	h, _ := newHandler(&fakeForwarder{err: errors.New("n8n is down")})

	reply := h.Handle(context.Background(), Incoming{ChatID: 100, Text: "/translate Metropolis"})
	if reply != ReplyUnavailable {
		t.Errorf("reply = %q, want %q", reply, ReplyUnavailable)
	}
}
