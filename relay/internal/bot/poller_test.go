package bot

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"slices"
	"strings"
	"testing"
	"time"

	tele "gopkg.in/telebot.v4"
)

// step is one scripted answer of the fake Telegram.
type step struct {
	updates []tele.Update
	err     error
}

// pollerHarness runs a backoffPoller against scripted answers. Waits finish
// at once and are recorded instead of being slept. When the script runs out,
// the poller is stopped.
type pollerHarness struct {
	p       *backoffPoller
	logs    *bytes.Buffer
	waits   []time.Duration
	offsets []int
	stop    chan struct{}
}

func newPollerHarness(steps ...step) *pollerHarness {
	h := &pollerHarness{logs: &bytes.Buffer{}, stop: make(chan struct{})}
	fired := make(chan time.Time)
	close(fired)

	h.p = &backoffPoller{
		ctx:        context.Background(),
		log:        slog.New(slog.NewTextHandler(h.logs, nil)),
		minBackoff: time.Second,
		maxBackoff: 8 * time.Second,
		after: func(d time.Duration) <-chan time.Time {
			h.waits = append(h.waits, d)
			return fired
		},
		fetch: func(_ *tele.Bot, offset int) ([]tele.Update, error) {
			h.offsets = append(h.offsets, offset)
			if len(steps) == 0 {
				close(h.stop)
				return nil, nil
			}
			s := steps[0]
			steps = steps[1:]
			return s.updates, s.err
		},
	}
	return h
}

// run polls until the script is used up and returns the delivered update IDs.
func (h *pollerHarness) run(t *testing.T) []int {
	t.Helper()
	dest := make(chan tele.Update, 16)
	done := make(chan struct{})
	go func() {
		h.p.Poll(nil, dest, h.stop)
		close(done)
	}()

	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("poller did not stop")
	}

	close(dest)
	var ids []int
	for u := range dest {
		ids = append(ids, u.ID)
	}
	return ids
}

func TestPollerDeliversUpdatesWithoutWaiting(t *testing.T) {
	h := newPollerHarness(
		step{updates: []tele.Update{{ID: 5}, {ID: 6}}},
		step{},
		step{updates: []tele.Update{{ID: 7}}},
	)

	ids := h.run(t)

	if want := []int{5, 6, 7}; !slices.Equal(ids, want) {
		t.Errorf("delivered %v, want %v", ids, want)
	}
	if want := []int{1, 7, 7, 8}; !slices.Equal(h.offsets, want) {
		t.Errorf("asked for offsets %v, want %v", h.offsets, want)
	}
	if len(h.waits) != 0 {
		t.Errorf("waited %v, want no waiting while polling works", h.waits)
	}
}

func TestPollerBacksOffAfterFailuresUpToTheLimit(t *testing.T) {
	down := step{err: errors.New("network is unreachable")}
	h := newPollerHarness(down, down, down, down, down, down)

	h.run(t)

	want := []time.Duration{
		time.Second, 2 * time.Second, 4 * time.Second,
		8 * time.Second, 8 * time.Second, 8 * time.Second,
	}
	if !slices.Equal(h.waits, want) {
		t.Errorf("waited %v, want %v", h.waits, want)
	}
	if !strings.Contains(h.logs.String(), "network is unreachable") {
		t.Errorf("log does not report the failure: %s", h.logs.String())
	}
}

func TestPollerResetsTheBackoffAfterASuccess(t *testing.T) {
	down := step{err: errors.New("network is unreachable")}
	h := newPollerHarness(down, down, step{updates: []tele.Update{{ID: 1}}}, down)

	ids := h.run(t)

	if want := []int{1}; !slices.Equal(ids, want) {
		t.Errorf("delivered %v, want %v", ids, want)
	}
	if want := []time.Duration{time.Second, 2 * time.Second, time.Second}; !slices.Equal(h.waits, want) {
		t.Errorf("waited %v, want %v", h.waits, want)
	}
	if want := []int{1, 1, 1, 2, 2}; !slices.Equal(h.offsets, want) {
		t.Errorf("asked for offsets %v, want %v", h.offsets, want)
	}
}

func TestPollerStopsWhileWaitingToRetry(t *testing.T) {
	for _, how := range []string{"stop", "context"} {
		ctx, cancel := context.WithCancel(context.Background())
		stop := make(chan struct{})
		waiting := make(chan struct{})

		p := &backoffPoller{
			ctx:        ctx,
			log:        slog.New(slog.NewTextHandler(&bytes.Buffer{}, nil)),
			minBackoff: time.Hour,
			maxBackoff: time.Hour,
			after: func(time.Duration) <-chan time.Time {
				close(waiting)
				return nil // never fires
			},
			fetch: func(*tele.Bot, int) ([]tele.Update, error) {
				return nil, errors.New("network is unreachable")
			},
		}

		done := make(chan struct{})
		go func() {
			p.Poll(nil, make(chan tele.Update), stop)
			close(done)
		}()

		<-waiting
		if how == "stop" {
			close(stop)
		} else {
			cancel()
		}

		select {
		case <-done:
		case <-time.After(2 * time.Second):
			t.Errorf("%s: poller kept waiting", how)
		}
		cancel()
	}
}

func TestPollerDoesNotReportTheRequestCancelledByShutdown(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	var logs bytes.Buffer

	p := &backoffPoller{
		ctx:        ctx,
		log:        slog.New(slog.NewTextHandler(&logs, nil)),
		minBackoff: time.Second,
		maxBackoff: time.Second,
		after:      time.After,
		fetch: func(*tele.Bot, int) ([]tele.Update, error) {
			cancel() // shutdown cancels the open request
			return nil, context.Canceled
		},
	}

	p.Poll(nil, make(chan tele.Update), make(chan struct{}))

	if logs.Len() != 0 {
		t.Errorf("logged on shutdown: %s", logs.String())
	}
}

func TestPollerStopsWhileDeliveringAnUpdate(t *testing.T) {
	stop := make(chan struct{})
	fetched := make(chan struct{})

	p := &backoffPoller{
		ctx:        context.Background(),
		log:        slog.New(slog.NewTextHandler(&bytes.Buffer{}, nil)),
		minBackoff: time.Second,
		maxBackoff: time.Second,
		after:      time.After,
		fetch: func(*tele.Bot, int) ([]tele.Update, error) {
			close(fetched)
			return []tele.Update{{ID: 5}}, nil
		},
	}

	done := make(chan struct{})
	go func() {
		p.Poll(nil, make(chan tele.Update), stop) // nobody takes the update
		close(done)
	}()

	<-fetched
	close(stop)

	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("poller kept waiting to deliver the update")
	}
	if p.lastUpdateID != 0 {
		t.Errorf("lastUpdateID = %d, want 0: the update was not delivered", p.lastUpdateID)
	}
}

func TestPollerDoesNotPollAfterShutdown(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	p := &backoffPoller{
		ctx:   ctx,
		log:   slog.New(slog.NewTextHandler(&bytes.Buffer{}, nil)),
		after: time.After,
		fetch: func(*tele.Bot, int) ([]tele.Update, error) {
			t.Error("asked Telegram for updates after shutdown")
			return nil, nil
		},
	}

	p.Poll(nil, make(chan tele.Update), make(chan struct{}))
}
