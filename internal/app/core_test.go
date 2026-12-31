//go:build integration

package app

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/amshithnair/ledgergrid/internal/domain"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"
	"github.com/twmb/franz-go/pkg/kgo"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestProof(t *testing.T) {
	if os.Getenv("PGHOST") != "testdb" || os.Getenv("PGDATABASE") != "proof" {
		t.Fatal("use compose.test.yaml")
	}
	c := context.Background()
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	db, err := pgxpool.New(c, "sslmode=disable")
	must(err)
	defer db.Close()
	sql := stdlib.OpenDBFromPool(db)
	defer sql.Close()
	must(goose.SetDialect("postgres"))
	must(goose.Up(sql, "../../migrations"))
	a := App{db}
	loan := uuid.New()
	makeMsg := func(kind, ref string, n int64) Message {
		e := domain.Event{ID: uuid.New(), Loan: loan, Type: kind, Schema: 1, Amount: n, Source: loan.String(), Ref: ref, Currency: "INR", At: time.Unix(0, 0).UTC()}
		must(a.Accept(c, e, e.ID.String()))
		m := Message{Event: e, Hash: hash(e)}
		must(db.QueryRow(c, "SELECT id FROM outbox WHERE event_id=$1", e.ID).Scan(&m.Delivery))
		return m
	}
	must(a.Process(c, makeMsg("LOAN_ACQUIRED", "orig", 100)))
	must(a.Process(c, makeMsg("LOAN_APPROVED", "ok", 0)))
	fund := makeMsg("LOAN_FUNDED", "fund", 100)
	run := func(q string) { _, err := db.Exec(c, q); must(err) }
	run("CREATE OR REPLACE FUNCTION fail_update() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected'; END $$; CREATE OR REPLACE TRIGGER inject BEFORE UPDATE ON loans FOR EACH ROW EXECUTE FUNCTION fail_update()")
	if a.Process(c, fund) == nil {
		t.Fatal("expected rollback")
	}
	run("DROP TRIGGER inject ON loans")
	check := func(balance, count int) {
		var actual, n int
		must(db.QueryRow(c, "SELECT outstanding_minor,(SELECT count(*) FROM journal_transactions WHERE loan_id=$1) FROM loans WHERE loan_id=$1", loan).Scan(&actual, &n))
		if actual != balance || count != n {
			t.Fatalf("balance %d count %d", actual, n)
		}
	}
	check(0, 0)
	must(a.Process(c, fund))
	must(a.Process(c, fund))
	check(100, 1)
	var wg sync.WaitGroup
	for _, m := range []Message{makeMsg("REPAYMENT_POSTED", "a", 70), makeMsg("REPAYMENT_POSTED", "b", 70)} {
		wg.Go(func() {
			if err := a.Process(c, m); err != nil {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	check(30, 2)
	var bad bool
	must(db.QueryRow(c, `SELECT EXISTS(SELECT FROM journal_entries GROUP BY event_id,currency HAVING count(*)<>2 OR sum(CASE side WHEN 'DEBIT' THEN amount_minor ELSE -amount_minor END)<>0) OR has_table_privilege('lg_runtime','journal_transactions','UPDATE,DELETE') OR has_table_privilege('lg_runtime','audit_events','UPDATE,DELETE')`).Scan(&bad))
	if bad {
		t.Fatal("journal or privilege failure")
	}

	// Use a unique topic and only the proof database. Leave the main consumer untouched.
	ctx, cancel := context.WithTimeout(c, 90*time.Second)
	defer cancel()
	topic := "proof-" + loan.String()
	run("UPDATE outbox SET due='infinity'")
	last := makeMsg("REPAYMENT_POSTED", "close", 30)
	_, err = db.Exec(c, "UPDATE outbox SET topic=$1 WHERE id=$2", topic, last.Delivery)
	must(err)
	client := func() *kgo.Client {
		k, err := kgo.NewClient(kgo.SeedBrokers("kafka:9092"), kgo.AllowAutoTopicCreation(), kgo.ConsumerGroup(topic), kgo.ConsumeTopics(topic), kgo.DisableAutoCommit(), kgo.ConsumeResetOffset(kgo.NewOffset().AtStart()))
		must(err)
		return k
	}
	k := client()
	// Fail only the publish marker, after the broker acknowledges.
	run("CREATE OR REPLACE FUNCTION fail_marker() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'marker fault'; END $$; CREATE OR REPLACE TRIGGER marker BEFORE UPDATE OF published_at ON outbox FOR EACH ROW EXECUTE FUNCTION fail_marker()")
	if err = a.Publish(ctx, k); err == nil || !strings.Contains(err.Error(), "marker fault") {
		t.Fatal(err)
	}
	run("DROP TRIGGER marker ON outbox")
	if err = a.Publish(ctx, k); !errors.Is(err, pgx.ErrNoRows) {
		t.Fatal("lease", err)
	}
	run("UPDATE outbox SET lease_until=now()-interval '1 second' WHERE lease_until IS NOT NULL")
	must(a.Publish(ctx, k))
	consume := func() *kgo.Record {
		f := k.PollRecords(ctx, 1)
		must(f.Err())
		must(ctx.Err())
		if len(f.Records()) != 1 {
			t.Fatal("missing delivery")
		}
		r := f.Records()[0]
		var m Message
		must(json.Unmarshal(r.Value, &m))
		if m.Delivery != last.Delivery || string(r.Key) != loan.String() {
			t.Fatal("wrong record")
		}
		must(a.Process(ctx, m))
		return r
	}
	first := consume()
	check(0, 3)
	k.Close() // exit after DB commit with no group offset commit
	k = client()
	defer k.Close()
	again := consume()
	if again.Offset != first.Offset {
		t.Fatal("no redelivery")
	}
	must(k.CommitRecords(ctx, again))
	duplicate := consume()
	if duplicate.Offset <= again.Offset {
		t.Fatal("no republish")
	}
	must(k.CommitRecords(ctx, duplicate))
	for _, body := range []string{"{", "{}"} {
		must(k.ProduceSync(ctx, &kgo.Record{Topic: topic, Key: duplicate.Key, Value: []byte(body)}).FirstErr())
		f := k.PollRecords(ctx, 1)
		must(f.Err())
		if len(f.Records()) != 1 || string(f.Records()[0].Value) != body {
			t.Fatal("missing malformed delivery")
		}
		record := f.Records()[0]
		must(a.consume(ctx, record))
		must(a.consume(ctx, record))
		must(k.CommitRecords(ctx, record))
	}
	var quarantined, audited int
	must(db.QueryRow(c, `SELECT (SELECT count(*) FROM broker_quarantine WHERE topic=$1),
		(SELECT count(*) FROM audit_events WHERE body->>'action'='QUARANTINED'
		AND starts_with(body->>'detail',$1 || ':'))`, topic).Scan(&quarantined, &audited))
	if quarantined != 2 || audited != 2 {
		t.Fatalf("quarantine rows=%d audits=%d", quarantined, audited)
	}
	must(k.ProduceSync(ctx, &kgo.Record{Topic: topic, Key: duplicate.Key, Value: duplicate.Value}).FirstErr())
	must(k.CommitRecords(ctx, consume()))
	check(0, 3)
	t.Logf("topic %s offsets %d %d %d", topic, first.Offset, again.Offset, duplicate.Offset)
	// Alter only our synthetic proof row on the disposable testdb.
	r := gin.New()
	for _, role := range []string{"VIEWER", "WRITER", "OPERATOR"} {
		t.Setenv(role+"_TOKEN", uuid.NewString())
	}
	t.Setenv("OPERATOR_ACCOUNTS", `{"reviewer":"`+os.Getenv("OPERATOR_TOKEN")+`","second":"`+uuid.NewString()+`"}`)
	a.Routes(r)
	verify := func(role string, want bool) {
		req := httptest.NewRequest("GET", "/api/v1/audit/verify", nil)
		req.Header.Set("Authorization", "Bearer "+os.Getenv(role+"_TOKEN"))
		res := httptest.NewRecorder()
		r.ServeHTTP(res, req)
		var result struct{ Valid bool }
		must(json.Unmarshal(res.Body.Bytes(), &result))
		if res.Code != 200 || result.Valid != want {
			t.Fatal(res.Body.String())
		}
	}
	for _, role := range []string{"VIEWER", "WRITER", "OPERATOR"} {
		verify(role, true)
	}
	unauthenticated := httptest.NewRequest("POST", "/api/v1/events", strings.NewReader("{}"))
	unauthenticated.Header.Set("Content-Type", "application/json")
	unauthenticatedResponse := httptest.NewRecorder()
	r.ServeHTTP(unauthenticatedResponse, unauthenticated)
	if unauthenticatedResponse.Code != 401 {
		t.Fatalf("unauthenticated event submission: %d %s", unauthenticatedResponse.Code, unauthenticatedResponse.Body.String())
	}
	for _, role := range []string{"VIEWER", "OPERATOR"} {
		req := httptest.NewRequest("POST", "/api/v1/events", strings.NewReader("{}"))
		req.Header.Set("Authorization", "Bearer "+os.Getenv(role+"_TOKEN"))
		req.Header.Set("Content-Type", "application/json")
		res := httptest.NewRecorder()
		r.ServeHTTP(res, req)
		if res.Code != 403 {
			t.Fatalf("%s event submission: %d %s", role, res.Code, res.Body.String())
		}
	}
	replayable := makeMsg("REPAYMENT_POSTED", "replay", 1)
	for length, want := range map[int]int{256: 409, 257: 422} {
		body := `{"reason":"` + strings.Repeat("₹", length) + `"}`
		req := httptest.NewRequest("POST", "/api/v1/events/"+replayable.Event.ID.String()+"/replay", strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer "+os.Getenv("OPERATOR_TOKEN"))
		req.Header.Set("Content-Type", "application/json")
		res := httptest.NewRecorder()
		r.ServeHTTP(res, req)
		if res.Code != want {
			t.Fatalf("reason length %d returned %d", length, res.Code)
		}
	}
	_, err = db.Exec(c, "UPDATE commands SET status='DLQ',reason='PREDECESSOR' WHERE event_id=$1", replayable.Event.ID)
	must(err)
	for _, role := range []string{"VIEWER", "WRITER"} {
		req := httptest.NewRequest("POST", "/api/v1/events/"+replayable.Event.ID.String()+"/replay", strings.NewReader(`{"reason":"repaired"}`))
		req.Header.Set("Authorization", "Bearer "+os.Getenv(role+"_TOKEN"))
		req.Header.Set("Content-Type", "application/json")
		res := httptest.NewRecorder()
		r.ServeHTTP(res, req)
		if res.Code != 403 {
			t.Fatalf("%s replay: %d %s", role, res.Code, res.Body.String())
		}
	}
	req := httptest.NewRequest("POST", "/api/v1/events/"+replayable.Event.ID.String()+"/replay", strings.NewReader(`{"reason":"predecessor repaired"}`))
	req.Header.Set("Authorization", "Bearer "+os.Getenv("OPERATOR_TOKEN"))
	req.Header.Set("Content-Type", "application/json")
	res := httptest.NewRecorder()
	r.ServeHTTP(res, req)
	requestID, err := uuid.Parse(res.Header().Get("X-Request-ID"))
	must(err)
	if res.Code != 202 {
		t.Fatalf("operator replay: %d %s", res.Code, res.Body.String())
	}
	var persistedRequestID uuid.UUID
	var actor, auditActor string
	must(db.QueryRow(c, `SELECT r.actor,a.body->>'actor' FROM replay_requests r JOIN audit_events a
		ON a.body->>'event_id'=r.event_id::text WHERE r.request_id=$1 AND a.body->>'action'='REPLAY'`, requestID).Scan(&actor, &auditActor))
	if actor != "operator:reviewer" || auditActor != actor {
		t.Fatal("incorrect authenticated operator attribution")
	}
	must(db.QueryRow(c, "SELECT request_id FROM replay_requests WHERE event_id=$1", replayable.Event.ID).Scan(&persistedRequestID))
	if persistedRequestID != requestID {
		t.Fatalf("replay request id %s, response request id %s", persistedRequestID, requestID)
	}
	var replayDetail string
	must(db.QueryRow(c, "SELECT body->>'detail' FROM audit_events WHERE body->>'action'='REPLAY' AND body->>'event_id'=$1", replayable.Event.ID.String()).Scan(&replayDetail))
	if !strings.Contains(replayDetail, "predecessor repaired") || !strings.Contains(replayDetail, requestID.String()) {
		t.Fatalf("replay audit detail missing reason or request id: %s", replayDetail)
	}
	req = httptest.NewRequest("POST", "/api/v1/events/"+replayable.Event.ID.String()+"/replay", strings.NewReader(`{"reason":"duplicate attempt"}`))
	req.Header.Set("Authorization", "Bearer "+os.Getenv("OPERATOR_TOKEN"))
	req.Header.Set("Content-Type", "application/json")
	res = httptest.NewRecorder()
	r.ServeHTTP(res, req)
	if res.Code != 409 {
		t.Fatalf("duplicate replay: %d %s", res.Code, res.Body.String())
	}
	var replayCount int
	must(db.QueryRow(c, "SELECT count(*) FROM replay_requests WHERE event_id=$1", replayable.Event.ID).Scan(&replayCount))
	if replayCount != 1 {
		t.Fatalf("replay request count %d", replayCount)
	}
	verify("VIEWER", true)
	var seq int64
	var original []byte
	must(db.QueryRow(c, "SELECT seq,body FROM audit_events ORDER BY seq DESC LIMIT 1").Scan(&seq, &original))
	defer func() {
		_, err := db.Exec(c, "UPDATE audit_events SET body=$1 WHERE seq=$2", original, seq)
		must(err)
		verify("VIEWER", true)
	}()
	_, err = db.Exec(c, "UPDATE audit_events SET body='{}' WHERE seq=$1", seq)
	must(err)
	verify("VIEWER", false)
}
