package bot

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"strings"
	"testing"

	"github.com/AleksaMCode/couchcall/relay/internal/forward"
)

type fakeForwarder struct {
	got []forward.Message
	err error
}

func (f *fakeForwarder) Forward(_ context.Context, msg forward.Message) error {
	f.got = append(f.got, msg)
	return f.err
}

func newHandler(fwd Forwarder) (*Handler, *bytes.Buffer) {
	var logs bytes.Buffer
	return NewHandler([]int64{100}, fwd, slog.New(slog.NewTextHandler(&logs, nil))), &logs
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
	h := NewHandler(nil, fwd, slog.New(slog.NewTextHandler(&bytes.Buffer{}, nil)))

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
