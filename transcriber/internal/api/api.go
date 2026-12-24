// Package api is the HTTP side of the transcriber: n8n starts a job through
// it and asks how far the job is.
package api

import (
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"

	"github.com/AleksaMCode/couchcall/transcriber/internal/job"
)

// SecretHeader carries the shared secret that every request about a job
// must have. It is the header the relay sends to n8n under the same name.
const SecretHeader = "X-Couchcall-Secret"

// maxBody is the largest request body that is read. A request names a path
// and a language, which is far less.
const maxBody = 64 << 10

// Jobs is what the endpoints need from the job manager.
type Jobs interface {
	Start(req job.Request) (job.Status, error)
	Status(id string) (job.Status, bool)
}

// failure is the body of every answer that is not a job.
type failure struct {
	Error string `json:"error"`
}

// New returns the handler of the service:
//
//	POST /jobs       starts a job for {"video": "...", "language": "..."}
//	GET  /jobs/{id}  returns the job as it is now
//	GET  /healthz    answers when the service runs
//
// The first two need the secret. A job is answered as a job.Status.
func New(jobs Jobs, secret string, log *slog.Logger) http.Handler {
	h := &handler{jobs: jobs, secret: secret, log: log}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	})
	mux.HandleFunc("POST /jobs", h.guard(h.start))
	mux.HandleFunc("GET /jobs/{id}", h.guard(h.status))
	return mux
}

type handler struct {
	jobs   Jobs
	secret string
	log    *slog.Logger
}

// guard lets a request through only when it carries the secret.
func (h *handler) guard(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		given := r.Header.Get(SecretHeader)
		if subtle.ConstantTimeCompare([]byte(given), []byte(h.secret)) != 1 {
			h.write(w, http.StatusUnauthorized, failure{"the secret is missing or wrong"})
			return
		}
		next(w, r)
	}
}

func (h *handler) start(w http.ResponseWriter, r *http.Request) {
	var req job.Request
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBody))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&req); err != nil {
		h.write(w, http.StatusBadRequest, failure{"the body is not a request: " + err.Error()})
		return
	}
	// Decode reads one value and stops. Anything after it but white space,
	// a second value or not, makes the body something else than a request.
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		h.write(w, http.StatusBadRequest, failure{"the body is not a request: something follows it"})
		return
	}

	status, err := h.jobs.Start(req)
	switch {
	case errors.Is(err, job.ErrInvalid):
		h.write(w, http.StatusBadRequest, failure{err.Error()})
	case errors.Is(err, job.ErrExists):
		h.write(w, http.StatusConflict, failure{err.Error()})
	case errors.Is(err, job.ErrBusy):
		// Its own status, so that it is not taken for a file that is there.
		h.write(w, http.StatusLocked, failure{err.Error()})
	case errors.Is(err, job.ErrFull):
		h.write(w, http.StatusTooManyRequests, failure{err.Error()})
	case err != nil:
		h.log.Error("could not start a job", "error", err)
		h.write(w, http.StatusInternalServerError, failure{"the job could not be started"})
	default:
		h.write(w, http.StatusAccepted, status)
	}
}

func (h *handler) status(w http.ResponseWriter, r *http.Request) {
	status, ok := h.jobs.Status(r.PathValue("id"))
	if !ok {
		// Also the answer for a job of before a restart: jobs are kept in
		// memory only.
		h.write(w, http.StatusNotFound, failure{"unknown job"})
		return
	}
	h.write(w, http.StatusOK, status)
}

func (h *handler) write(w http.ResponseWriter, code int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	if err := json.NewEncoder(w).Encode(body); err != nil {
		h.log.Error("could not write the answer", "error", err)
	}
}
