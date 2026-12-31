package app

import (
	"crypto/subtle"
	"encoding/json"
	"errors"
	"github.com/amshithnair/ledgergrid/internal/domain"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"io"
	"log/slog"
	"net/http"
	"os"
	"strings"
	"unicode/utf8"
)

func fail(g *gin.Context, n int, code string) {
	g.AbortWithStatusJSON(n, gin.H{"code": code, "message": http.StatusText(n), "request_id": g.GetString("id")})
}
func result(g *gin.Context, err error, v any) {
	switch {
	case err == nil:
		g.JSON(202, v)
	case errors.Is(err, conflict):
		fail(g, 409, "CONFLICT")
	case errors.Is(err, pgx.ErrNoRows):
		fail(g, 404, "NOT_FOUND")
	default:
		slog.Error("database", "request_id", g.GetString("id"), "error", err)
		fail(g, 503, "UNAVAILABLE")
	}
}
func decode(g *gin.Context, v any) bool {
	d := json.NewDecoder(http.MaxBytesReader(g.Writer, g.Request.Body, 1<<20))
	d.DisallowUnknownFields()
	return g.ContentType() == "application/json" && d.Decode(v) == nil && d.Decode(new(any)) == io.EOF
}
func (a App) Routes(r *gin.Engine) {
	var auth gin.HandlerFunc
	if os.Getenv("LEDGERGRID_PROFILE") == "aws" {
		auth = cognitoAuth()
	} else {
		auth = labAuth()
	}
	a.routes(r, auth)
}
func labAuth() gin.HandlerFunc {
	tokens := map[string]string{}
	operators := map[string]string{}
	if raw := os.Getenv("OPERATOR_ACCOUNTS"); raw != "" {
		if json.Unmarshal([]byte(raw), &operators) != nil || len(operators) == 0 {
			panic("invalid operator accounts")
		}
	}
	actors := map[string]string{}
	requireNamed := os.Getenv("REQUIRE_NAMED_OPERATORS")
	if requireNamed != "" && requireNamed != "true" && requireNamed != "false" {
		panic("invalid REQUIRE_NAMED_OPERATORS")
	}
	if requireNamed == "true" && len(operators) == 0 {
		panic("named operator accounts required")
	}
	for _, role := range []string{"WRITER", "VIEWER", "OPERATOR"} {
		token := os.Getenv(role + "_TOKEN")
		if role == "OPERATOR" {
			if len(operators) == 0 {
				operators["shared-lab"] = token
			}
			for name, credential := range operators {
				if !domain.Identifier.MatchString(name) || len(credential) < 32 || tokens[credential] != "" ||
					requireNamed == "true" && (name == "shared-lab" || credential == token) {
					panic("invalid or duplicate operator credential")
				}
				tokens[credential] = role
				actors[credential] = "operator:" + name
			}
			continue
		}
		if len(token) < 32 || tokens[token] != "" {
			panic("missing or repeated token")
		}
		tokens[token] = role
	}
	return func(g *gin.Context) {
		for token, role := range tokens {
			if subtle.ConstantTimeCompare([]byte(g.GetHeader("Authorization")), []byte("Bearer "+token)) == 1 {
				g.Set("role", role)
				g.Set("actor", actors[token])
				return
			}
		}
		fail(g, 401, "AUTH_REQUIRED")
	}
}
func (a App) routes(r *gin.Engine, auth gin.HandlerFunc) {
	v := r.Group("/api/v1", traceRequest, func(g *gin.Context) {
		id := uuid.NewString()
		g.Set("id", id)
		g.Header("X-Request-ID", id)
		g.Header("Cache-Control", "no-store")
		if len(g.Request.Header.Values("Authorization")) != 1 {
			fail(g, 401, "AUTH_REQUIRED")
			return
		}
		auth(g)
	})
	role := func(name string) gin.HandlerFunc {
		return func(g *gin.Context) {
			if g.GetString("role") != name {
				fail(g, 403, "FORBIDDEN")
			}
		}
	}
	v.GET("/overview", a.Overview)
	v.POST("/events", role("WRITER"), func(g *gin.Context) {
		var e domain.Event
		k := g.GetHeader("Idempotency-Key")
		if !domain.Identifier.MatchString(k) || !decode(g, &e) || !e.Valid() {
			fail(g, 422, "INVALID_EVENT")
			return
		}
		result(g, a.Accept(g.Request.Context(), e, k), gin.H{"event_id": e.ID, "status": "ACCEPTED"})
	})
	v.POST("/events/:id/replay", role("OPERATOR"), func(g *gin.Context) {
		var b struct {
			Reason string `json:"reason"`
		}
		id, err := uuid.Parse(g.Param("id"))
		if err != nil || !decode(g, &b) || strings.TrimSpace(b.Reason) == "" || utf8.RuneCountInString(b.Reason) > 256 {
			fail(g, 422, "INVALID_REPLAY")
			return
		}
		c := g.Request.Context()
		err = pgx.BeginFunc(c, a.DB, func(t pgx.Tx) error {
			tag, err := t.Exec(c, "UPDATE commands SET status='ACCEPTED',generation=generation+1,attempts=0,reason='',updated_at=clock_timestamp() WHERE event_id=$1 AND status='DLQ' AND reason='PREDECESSOR'", id)
			if err != nil {
				return err
			}
			if tag.RowsAffected() != 1 {
				return conflict
			}
			requestID := uuid.MustParse(g.GetString("id"))
			actor := g.GetString("actor")
			if _, err = t.Exec(c, "INSERT INTO replay_requests(event_id,reason,request_id,actor) VALUES($1,$2,$3,$4)", id, b.Reason, requestID, actor); err != nil {
				return err
			}
			if _, err = t.Exec(c, "INSERT INTO outbox(event_id,traceparent) VALUES($1,$2)", id, traceParent(c)); err != nil {
				return err
			}
			_, err = t.Exec(c, "SELECT append_audit($1,'REPLAY',$2,$3)", actor, id, b.Reason+"; request_id="+requestID.String())
			return err
		})
		result(g, err, gin.H{"event_id": id, "status": "ACCEPTED"})
	})
	read := func(path, q string, list bool) {
		v.GET(path, func(g *gin.Context) {
			q := q
			args := []any{}
			for _, x := range []string{g.Param("id"), g.Query("cursor"), g.Query("status"), g.Query("type"), g.Query("loan_id"), g.Query("event_id")} {
				args = append(args, x)
			}
			if list {
				q = "SELECT coalesce(json_agg(x),'[]') FROM (" + q + " LIMIT 100) x"
			} else {
				q = "SELECT row_to_json(x) FROM (" + q + ") x"
			}
			var b []byte
			err := a.DB.QueryRow(g.Request.Context(), "WITH f AS (SELECT $1::text id,$2::text cur,$3::text st,$4::text typ,$5::text loan,$6::text ev) "+q, args...).Scan(&b)
			if err != nil {
				result(g, err, nil)
				return
			}
			g.Data(200, "application/json", b)
		})
	}
	v.POST("/reconciliation/batches", role("OPERATOR"), a.importBatch)
	v.POST("/reconciliation/runs", role("OPERATOR"), a.reconcile)
	read("/reconciliation/runs/:id", "SELECT r.* FROM reconciliation_runs r,f WHERE run_id::text=id", false)
	read("/reconciliation/runs", "SELECT r.* FROM reconciliation_runs r,f WHERE run_id::text>cur ORDER BY run_id", true)
	const events = "SELECT event_id,source,event_type,loan_id,business_ref,status,attempts,generation,reason,accepted_at,updated_at,payload FROM commands,f WHERE "
	read("/events/:id", events+"event_id::text=f.id", false)
	read("/events", events+"event_id::text>cur AND (st='' OR status=st) AND (typ='' OR event_type=typ) AND (loan='' OR loan_id::text=loan) ORDER BY event_id", true)
	read("/loans/:id", "SELECT l.* FROM loans l,f WHERE loan_id::text=id", false)
	read("/loans", "SELECT l.* FROM loans l,f WHERE loan_id::text>cur AND (st='' OR status=st) ORDER BY loan_id", true)
	read("/loans/:id/journal", `SELECT j.*,sum(CASE side WHEN 'DEBIT' THEN amount_minor ELSE -amount_minor END) OVER(PARTITION BY event_id,currency)=0 balanced FROM journal_entries j,f WHERE loan_id::text=id AND event_id::text>cur ORDER BY event_id,side`, true)
	read("/audit", `SELECT a.* FROM audit_events a,f WHERE lpad(seq::text,20,'0')>lpad(coalesce(nullif(cur,''),'0'),20,'0') AND (ev='' OR body->>'event_id'=ev) AND (loan='' OR EXISTS(SELECT FROM commands WHERE event_id::text=body->>'event_id' AND loan_id::text=loan)) ORDER BY seq`, true)
	read("/audit/verify", `WITH chain AS (SELECT *,row_number() OVER w n,lag(digest,1,decode(repeat('00',32),'hex')) OVER w prior FROM audit_events WINDOW w AS (ORDER BY seq)),
bad AS (SELECT min(n) n FROM chain WHERE seq<>n OR prev<>prior OR digest<>sha256(prev||int4send(octet_length(body::text))||convert_to(body::text,'UTF8')))
SELECT n IS NULL AND seq=(SELECT count(*) FROM chain) AND digest=coalesce((SELECT digest FROM chain ORDER BY seq DESC LIMIT 1),decode(repeat('00',32),'hex')) valid,coalesce(n-1,(SELECT count(*) FROM chain)) last_verified FROM bad,audit_heads`, false)
}
