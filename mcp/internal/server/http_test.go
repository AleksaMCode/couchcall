package server

import (
	"bytes"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

const testToken = "0123456789abcdef"

// headers adds headers to every request of a client.
type headers struct {
	values map[string]string
	next   http.RoundTripper
}

func (h headers) RoundTrip(r *http.Request) (*http.Response, error) {
	r = r.Clone(r.Context())
	for name, value := range h.values {
		r.Header.Set(name, value)
	}
	return h.next.RoundTrip(r)
}

func newHTTPServer(t *testing.T, asker *fakeAsker) *httptest.Server {
	t.Helper()
	s := New(Options{
		Commands: asker, Requests: asker, Starter: asker, Jobs: asker,
		Log: slog.New(slog.NewTextHandler(&bytes.Buffer{}, nil)),
	})
	srv := httptest.NewServer(Handler(s, testToken))
	t.Cleanup(srv.Close)
	return srv
}

func TestAClientWithTheTokenCallsAToolOverHTTP(t *testing.T) {
	t.Parallel()
	asker := &fakeAsker{answers: map[string]string{
		"films count": `{"ok":true,"title":"Films in the library: 2","empty":"Films in the library: 2","lines":[]}`,
	}}
	srv := newHTTPServer(t, asker)

	transport := &mcp.StreamableClientTransport{
		Endpoint: srv.URL + Path,
		HTTPClient: &http.Client{
			Transport: headers{map[string]string{"Authorization": "Bearer " + testToken}, http.DefaultTransport},
		},
	}
	session, err := mcp.NewClient(&mcp.Implementation{Name: "test", Version: "1"}, nil).
		Connect(t.Context(), transport, nil)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	defer session.Close()

	text, isError := call(t, session, "list_films", map[string]any{"show": "count"})
	if isError || text != "Films in the library: 2" {
		t.Errorf("answer = (%q, error %v), want the number", text, isError)
	}
}

func TestRequestsWithoutTheTokenAreRefused(t *testing.T) {
	t.Parallel()
	asker := &fakeAsker{}
	srv := newHTTPServer(t, asker)

	const body = `{"jsonrpc":"2.0","id":1,"method":"tools/list"}`
	for name, authorization := range map[string]string{
		"no header":      "",
		"wrong token":    "Bearer 0123456789abcdeX",
		"longer token":   "Bearer " + testToken + "0",
		"not a bearer":   "Basic " + testToken,
		"the token only": testToken,
	} {
		req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, srv.URL+Path, strings.NewReader(body))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Accept", "application/json, text/event-stream")
		if authorization != "" {
			req.Header.Set("Authorization", authorization)
		}
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		answer, _ := io.ReadAll(resp.Body)
		resp.Body.Close()
		if resp.StatusCode != http.StatusUnauthorized {
			t.Errorf("%s: status = %d, want 401", name, resp.StatusCode)
		}
		if resp.Header.Get("WWW-Authenticate") != "Bearer" {
			t.Errorf("%s: the answer does not ask for a bearer token", name)
		}
		if strings.Contains(string(answer), "list_films") {
			t.Errorf("%s: the tools were listed: %s", name, answer)
		}
	}
	if len(asker.asked) != 0 {
		t.Errorf("asked %+v, want nothing", asker.asked)
	}
}

func TestTheTokenIsAcceptedInAnyCaseOfBearer(t *testing.T) {
	t.Parallel()
	srv := newHTTPServer(t, &fakeAsker{})

	body := `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18",` +
		`"capabilities":{},"clientInfo":{"name":"test","version":"1"}}}`
	req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, srv.URL+Path, strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json, text/event-stream")
	req.Header.Set("Authorization", "bearer "+testToken)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		answer, _ := io.ReadAll(resp.Body)
		t.Errorf("status = %d, want 200: %s", resp.StatusCode, answer)
	}
}

func TestOnlyTheMCPPathIsServed(t *testing.T) {
	t.Parallel()
	srv := newHTTPServer(t, &fakeAsker{})

	req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, srv.URL+"/", http.NoBody)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Authorization", "Bearer "+testToken)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusNotFound {
		t.Errorf("status = %d, want 404", resp.StatusCode)
	}
}

func TestARequestFromAnotherSiteIsRefused(t *testing.T) {
	t.Parallel()
	srv := newHTTPServer(t, &fakeAsker{})

	req, err := http.NewRequestWithContext(
		t.Context(), http.MethodPost, srv.URL+Path, strings.NewReader(`{"jsonrpc":"2.0","id":1,"method":"tools/list"}`),
	)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+testToken)
	// What a browser sends for a page of another site.
	req.Header.Set("Sec-Fetch-Site", "cross-site")
	req.Header.Set("Origin", "https://example.com")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusForbidden {
		t.Errorf("status = %d, want 403", resp.StatusCode)
	}
}
