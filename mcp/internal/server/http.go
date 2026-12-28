package server

import (
	"crypto/sha256"
	"crypto/subtle"
	"net/http"
	"strings"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// Path is where the server is reached.
const Path = "/mcp"

// Handler serves s over MCP's Streamable HTTP at Path, to clients that send
// token as their bearer token. Everything else is refused.
func Handler(s *mcp.Server, token string) http.Handler {
	// Each call stands for itself: the tools keep nothing between calls, so
	// the server keeps no sessions either.
	streamable := mcp.NewStreamableHTTPHandler(
		func(*http.Request) *mcp.Server { return s },
		&mcp.StreamableHTTPOptions{Stateless: true},
	)
	mux := http.NewServeMux()
	// Refuses what a web page in a browser would send from another site.
	mux.Handle(Path, http.NewCrossOriginProtection().Handler(requireToken(token, streamable)))
	return mux
}

// requireToken lets a request through only when it carries token as its
// bearer token.
func requireToken(token string, next http.Handler) http.Handler {
	want := sha256.Sum256([]byte(token))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		scheme, given, _ := strings.Cut(r.Header.Get("Authorization"), " ")
		got := sha256.Sum256([]byte(strings.TrimSpace(given)))
		// Hashed first, so the comparison takes the same time for any length.
		if !strings.EqualFold(scheme, "Bearer") || subtle.ConstantTimeCompare(got[:], want[:]) != 1 {
			w.Header().Set("WWW-Authenticate", "Bearer")
			http.Error(w, "a valid bearer token is required", http.StatusUnauthorized)
			return
		}
		next.ServeHTTP(w, r)
	})
}
