package app

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/amshithnair/ledgergrid/internal/domain"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type App struct{ DB *pgxpool.Pool }

var conflict = errors.New("conflict")

func hash(v any) string { b, _ := json.Marshal(v); return fmt.Sprintf("%x", sha256.Sum256(b)) }
func (a App) Accept(c context.Context, e domain.Event, key string) error {
	e.At = e.At.UTC()
	return pgx.BeginFunc(c, a.DB, func(t pgx.Tx) error {
		h := hash(e)
		r, err := t.Exec(c, `INSERT INTO commands(event_id,source,idem,payload_hash,loan_id,event_type,business_ref,payload) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING`, e.ID, e.Source, key, h, e.Loan, e.Type, e.Ref, e)
		if err != nil {
			return err
		}
		if r.RowsAffected() == 0 {
			var same bool
			err = t.QueryRow(c, "SELECT EXISTS(SELECT FROM commands WHERE source=$1 AND idem=$2 AND payload_hash=$3)", e.Source, key, h).Scan(&same)
			if err != nil {
				return err
			}
			if !same {
				return conflict
			}
			return nil
		}
		if _, err = t.Exec(c, "INSERT INTO outbox(event_id,traceparent) VALUES($1,$2)", e.ID, traceParent(c)); err != nil {
			return err
		}
		_, err = t.Exec(c, "SELECT append_audit('writer','ACCEPTED',$1,$2)", e.ID, h)
		return err
	})
}

type Message struct {
	Event    domain.Event `json:"event"`
	Hash     string       `json:"payload_hash"`
	Delivery int64        `json:"outbox_id"`
}

func (a App) Process(c context.Context, m Message) error {
	e := m.Event
	if !e.Valid() || m.Hash != hash(e) {
		return errors.New("invalid envelope")
	}
	return pgx.BeginFunc(c, a.DB, func(t pgx.Tx) error {
		var status string
		var attempts int
		var current int64
		err := t.QueryRow(c, `SELECT status,attempts FROM commands WHERE event_id=$1 AND payload_hash=$2 FOR UPDATE`, e.ID, m.Hash).Scan(&status, &attempts)
		if err == nil {
			err = t.QueryRow(c, "SELECT max(id) FROM outbox WHERE event_id=$1", e.ID).Scan(&current)
		}
		if err != nil {
			return err
		}
		if current != m.Delivery || status != "ACCEPTED" && status != "RETRY" {
			return nil
		}
		exec := func(q string, args ...any) error { _, err := t.Exec(c, q, args...); return err }
		finish := func(out, reason string) error {
			if out == "RETRY" {
				if attempts >= 4 {
					out = "DLQ"
					err = exec("INSERT INTO outbox(event_id,topic,traceparent) VALUES($1,'ledgergrid.dlq.v1',$2)", e.ID, traceParent(c))
				} else {
					err = exec("INSERT INTO outbox(event_id,due,traceparent) VALUES($1,clock_timestamp()+(power(2,$2::int)+random()*0.25)*interval '1 second',$3)", e.ID, attempts, traceParent(c))
				}
			} else {
				err = exec("INSERT INTO processed_events(event_id,outcome) VALUES($1,$2)", e.ID, out)
			}
			if err != nil {
				return err
			}
			if err = exec("UPDATE commands SET status=$2,reason=$3,attempts=attempts+1,updated_at=clock_timestamp() WHERE event_id=$1", e.ID, out, reason); err != nil {
				return err
			}
			return exec("SELECT append_audit('worker',$1,$2,$3)", out, e.ID, reason)
		}
		// Serialize missing rows as well as existing loans.
		if err = exec("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", e.Loan.String()); err != nil {
			return err
		}
		var s domain.State
		err = t.QueryRow(c, "SELECT status,currency,principal_minor,outstanding_minor,version FROM loans WHERE loan_id=$1 FOR UPDATE", e.Loan).Scan(&s.Status, &s.Currency, &s.Principal, &s.Outstanding, &s.Version)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		semantic := hash([]any{e.Loan, e.Currency, e.Amount})
		if e.Financial() {
			if err = exec("SELECT pg_advisory_xact_lock(hashtextextended($1,1))", e.Source+"/"+e.Type+"/"+e.Ref); err != nil {
				return err
			}
			var old string
			err = t.QueryRow(c, "SELECT semantic_hash FROM business_operations WHERE source=$1 AND event_type=$2 AND business_ref=$3", e.Source, e.Type, e.Ref).Scan(&old)
			if err == nil {
				if old == semantic {
					return finish("DUPLICATE", "SAME_INTENT")
				}
				return finish("REJECTED", "REFERENCE_CONFLICT")
			}
			if !errors.Is(err, pgx.ErrNoRows) {
				return err
			}
		}
		next, reason := s.Apply(e)
		if reason == "PREDECESSOR" {
			return finish("RETRY", reason)
		}
		if reason != "" {
			return finish("REJECTED", reason)
		}
		if e.Financial() {
			if err = exec("INSERT INTO business_operations VALUES($1,$2,$3,$4,$5)", e.Source, e.Type, e.Ref, semantic, e.ID); err != nil {
				return err
			}
			if err = exec("INSERT INTO journal_transactions(event_id,loan_id,event_type,source,business_ref,currency,amount_minor) VALUES($1,$2,$3,$4,$5,$6,$7)", e.ID, e.Loan, e.Type, e.Source, e.Ref, e.Currency, e.Amount); err != nil {
				return err
			}
		}
		if err = exec(`INSERT INTO loans(loan_id,currency,principal_minor,outstanding_minor,status,version) VALUES($1,$2,$3,$4,$5,$6)
ON CONFLICT(loan_id) DO UPDATE SET outstanding_minor=excluded.outstanding_minor,status=excluded.status,version=excluded.version,updated_at=clock_timestamp()`, e.Loan, next.Currency, next.Principal, next.Outstanding, next.Status, next.Version); err != nil {
			return err
		}
		return finish("APPLIED", "")
	})
}
