package bot

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	tele "gopkg.in/telebot.v4"

	"github.com/AleksaMCode/couchcall/relay/internal/forward"
)

const (
	testToken = "123:test"

	// How long the fake Telegram holds a poll open when it has nothing to
	// deliver. The real one holds it for pollTimeout.
	emptyPoll = 50 * time.Millisecond

	// One message from the allowed chat, the way getUpdates returns it.
	allowedUpdate = `{"update_id":1,"message":{"message_id":7,"text":"get me Saltmarsh",` +
		`"chat":{"id":100,"type":"private"},"from":{"id":5,"first_name":"AM"}}}`
	// One message from a chat that is not on the allowlist.
	strangerUpdate = `{"update_id":2,"message":{"message_id":8,"text":"get me Saltmarsh",` +
		`"chat":{"id":999,"type":"private"},"from":{"id":6,"first_name":"XY"}}}`
)

// fakeTelegram stands in for the Telegram API. It answers the calls the relay
// makes and records what it was asked.
type fakeTelegram struct {
	url string

	// polls receives the parameters of every getUpdates call and sent those
	// of every sendMessage call.
	polls chan map[string]string
	sent  chan map[string]string

	mu sync.Mutex
	// batches holds the answers to the next getUpdates calls, each the JSON
	// of a list of updates. When it is used up, a call is held open for
	// emptyPoll and then answered with no updates, as a long poll with
	// nothing to deliver is, unless the relay cancels it first.
	batches []string
	// failing names the methods that are answered with an error.
	failing map[string]bool
}

func newFakeTelegram(t *testing.T, batches ...string) *fakeTelegram {
	t.Helper()
	f := &fakeTelegram{
		polls:   make(chan map[string]string, 16),
		sent:    make(chan map[string]string, 16),
		batches: batches,
		failing: map[string]bool{},
	}
	closed := make(chan struct{})

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		method, ok := strings.CutPrefix(r.URL.Path, "/bot"+testToken+"/")
		if !ok {
			http.NotFound(w, r)
			return
		}
		body, _ := io.ReadAll(r.Body)
		var params map[string]string
		_ = json.Unmarshal(body, &params) // getMe sends no parameters

		f.mu.Lock()
		failing := f.failing[method]
		f.mu.Unlock()
		if failing {
			fmt.Fprint(w, `{"ok":false,"error_code":500,"description":"Telegram is broken"}`)
			return
		}

		switch method {
		case "getMe":
			fmt.Fprint(w, `{"ok":true,"result":{"id":1,"is_bot":true,"username":"couchcall_test_bot"}}`)
		case "deleteWebhook":
			fmt.Fprint(w, `{"ok":true,"result":true}`)
		case "getUpdates":
			select {
			case f.polls <- params:
			default: // the test has stopped reading
			}
			f.mu.Lock()
			var batch string
			if len(f.batches) > 0 {
				batch, f.batches = f.batches[0], f.batches[1:]
			}
			f.mu.Unlock()
			if batch == "" {
				select {
				case <-time.After(emptyPoll):
				case <-r.Context().Done():
				case <-closed:
				}
				batch = "[]"
			}
			fmt.Fprint(w, `{"ok":true,"result":`+batch+`}`)
		case "sendMessage":
			f.sent <- params
			fmt.Fprint(w, `{"ok":true,"result":{"message_id":9,"chat":{"id":100,"type":"private"}}}`)
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(func() {
		close(closed)
		srv.Close()
	})

	f.url = srv.URL
	return f
}

func (f *fakeTelegram) fail(method string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.failing[method] = true
}

// chanForwarder hands every forwarded message to the test over a channel. The
// relay calls it from goroutines of its own.
type chanForwarder struct {
	got chan forward.Message
}

func (f chanForwarder) Forward(_ context.Context, msg forward.Message) error {
	f.got <- msg
	return nil
}

func (chanForwarder) ForwardCommand(context.Context, forward.Command) error { return nil }

func (chanForwarder) ForwardTitleCommand(context.Context, forward.TitleCommand) error { return nil }

// lockedBuffer is a log destination that can be read while the relay runs.
type lockedBuffer struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (b *lockedBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.Write(p)
}

func (b *lockedBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.String()
}

// relayRun is a relay started against a fakeTelegram.
type relayRun struct {
	fwd    chanForwarder
	logs   *lockedBuffer
	cancel context.CancelFunc
	done   chan error
}

// startRelay runs the relay for chat 100 against tg until the test ends or
// calls stop.
func startRelay(t *testing.T, tg *fakeTelegram) *relayRun {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)

	r := &relayRun{
		fwd:    chanForwarder{got: make(chan forward.Message, 16)},
		logs:   &lockedBuffer{},
		cancel: cancel,
		done:   make(chan error, 1),
	}
	log := slog.New(slog.NewTextHandler(r.logs, nil))
	h := NewHandler([]int64{100}, r.fwd, r.fwd, r.fwd, log)

	go func() { r.done <- run(ctx, tg.url, testToken, h, log) }()
	return r
}

// stop shuts the relay down and returns what run returned.
func (r *relayRun) stop(t *testing.T) error {
	t.Helper()
	r.cancel()
	return receive(t, r.done, "the relay to stop")
}

// receive returns the next value of ch and fails the test when none arrives.
func receive[T any](t *testing.T, ch <-chan T, what string) T {
	t.Helper()
	select {
	case v := <-ch:
		return v
	case <-time.After(5 * time.Second):
		t.Fatalf("timed out waiting for %s", what)
		panic("unreachable")
	}
}

func TestRunForwardsAMessageAndReplies(t *testing.T) {
	tg := newFakeTelegram(t, "["+allowedUpdate+"]")
	r := startRelay(t, tg)

	want := forward.Message{ChatID: 100, MessageID: 7, Text: "get me Saltmarsh", From: "AM"}
	if got := receive(t, r.fwd.got, "the forwarded message"); got != want {
		t.Errorf("forwarded %+v, want %+v", got, want)
	}

	reply := receive(t, tg.sent, "the reply")
	if reply["chat_id"] != "100" || reply["text"] != ReplyAccepted {
		t.Errorf("replied %v, want %q to chat 100", reply, ReplyAccepted)
	}

	if err := r.stop(t); err != nil {
		t.Errorf("run returned %v, want nil after shutdown", err)
	}
	if logs := r.logs.String(); !strings.Contains(logs, "relay started") ||
		!strings.Contains(logs, "bot=couchcall_test_bot") {
		t.Errorf("log does not report the start with the bot's name: %s", logs)
	}
}

func TestRunAsksOnlyForNewMessages(t *testing.T) {
	tg := newFakeTelegram(t, "["+allowedUpdate+"]")
	r := startRelay(t, tg)

	first := receive(t, tg.polls, "the first poll")
	if first["offset"] != "1" || first["timeout"] != "30" || first["allowed_updates"] != `["message"]` {
		t.Errorf("first poll asked for %v, want offset 1, timeout 30, only messages", first)
	}
	if second := receive(t, tg.polls, "the second poll"); second["offset"] != "2" {
		t.Errorf("second poll asked for offset %q, want 2: the update after the one received", second["offset"])
	}

	if err := r.stop(t); err != nil {
		t.Errorf("run returned %v, want nil after shutdown", err)
	}
}

func TestRunDoesNotReplyToOtherChats(t *testing.T) {
	tg := newFakeTelegram(t, "["+strangerUpdate+"]")
	r := startRelay(t, tg)

	// The handler logs the stranger's chat ID, which shows the message was
	// handled before the relay is stopped.
	waitForLog(t, r.logs, "chat_id=999")
	if err := r.stop(t); err != nil {
		t.Errorf("run returned %v, want nil after shutdown", err)
	}

	select {
	case reply := <-tg.sent:
		t.Errorf("replied %v, want silence", reply)
	case msg := <-r.fwd.got:
		t.Errorf("forwarded %+v, want nothing", msg)
	default:
	}
}

func TestRunLogsAReplyThatCouldNotBeSent(t *testing.T) {
	tg := newFakeTelegram(t, "["+allowedUpdate+"]")
	tg.fail("sendMessage")
	r := startRelay(t, tg)

	waitForLog(t, r.logs, "telegram error")
	if logs := r.logs.String(); !strings.Contains(logs, "Telegram is broken") {
		t.Errorf("log does not give the reason: %s", logs)
	}
	if err := r.stop(t); err != nil {
		t.Errorf("run returned %v, want nil after shutdown", err)
	}
}

func TestRunFailsWhenTelegramCannotBeReached(t *testing.T) {
	for method, want := range map[string]string{
		"getMe":         "connect to Telegram",
		"deleteWebhook": "remove webhook",
	} {
		tg := newFakeTelegram(t)
		tg.fail(method)
		r := startRelay(t, tg)

		err := receive(t, r.done, "run to give up")
		if err == nil || !strings.Contains(err.Error(), want) {
			t.Errorf("%s fails: run returned %v, want an error with %q", method, err, want)
		}
	}
}

func TestTelegramFetchReportsWhatItCannotUse(t *testing.T) {
	for name, tc := range map[string]struct {
		prepare func(*fakeTelegram)
		batch   string
		want    string
	}{
		"an error from Telegram": {
			prepare: func(tg *fakeTelegram) { tg.fail("getUpdates") },
			want:    "Telegram is broken",
		},
		"an answer that is not a list of updates": {
			prepare: func(*fakeTelegram) {},
			batch:   `"nonsense"`,
			want:    "decode getUpdates response",
		},
	} {
		tg := newFakeTelegram(t, tc.batch)
		tc.prepare(tg)
		b, err := tele.NewBot(tele.Settings{URL: tg.url, Token: testToken, Offline: true})
		if err != nil {
			t.Fatalf("%s: NewBot: %v", name, err)
		}

		updates, err := telegramFetch(time.Second, []string{"message"})(b, 1)
		if err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("%s: fetch returned %v, want an error with %q", name, err, tc.want)
		}
		if len(updates) != 0 {
			t.Errorf("%s: fetch returned updates %+v with the error", name, updates)
		}
	}
}

func TestSenderName(t *testing.T) {
	for _, tc := range []struct {
		name string
		user *tele.User
		want string
	}{
		{"no sender", nil, ""},
		{"first name", &tele.User{FirstName: "AM", Username: "am_handle"}, "AM"},
		{"only a username", &tele.User{Username: "am_handle"}, "am_handle"},
		{"neither", &tele.User{}, ""},
	} {
		if got := senderName(tc.user); got != tc.want {
			t.Errorf("%s: senderName = %q, want %q", tc.name, got, tc.want)
		}
	}
}

// waitForLog waits until the log contains text.
func waitForLog(t *testing.T, logs *lockedBuffer, text string) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for !strings.Contains(logs.String(), text) {
		if time.Now().After(deadline) {
			t.Fatalf("log never contained %q: %s", text, logs.String())
		}
		time.Sleep(5 * time.Millisecond)
	}
}
