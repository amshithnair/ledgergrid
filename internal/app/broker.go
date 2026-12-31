package app

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"github.com/jackc/pgx/v5"
	"github.com/twmb/franz-go/pkg/kgo"
	"go.opentelemetry.io/otel/trace"
	"log/slog"
	"time"
)

func (a App) Publish(c context.Context, k *kgo.Client) error {
	var m Message
	var topic string
	var parent string
	var attempt int
	err := a.DB.QueryRow(c, `WITH claim AS (
UPDATE outbox SET attempts=attempts+1,lease_until=clock_timestamp()+interval '15 seconds'
WHERE id=(SELECT id FROM outbox WHERE published_at IS NULL AND due<=now() AND (lease_until IS NULL OR lease_until<now()) ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED)
RETURNING *)
SELECT id,topic,claim.attempts,payload,payload_hash,coalesce(traceparent,'') FROM claim JOIN commands USING(event_id)`).Scan(&m.Delivery, &topic, &attempt, &m.Event, &m.Hash, &parent)
	if err != nil {
		return err
	}
	b, err := json.Marshal(m)
	if err != nil {
		return err
	}
	c, span := messageSpan(c, parent, "outbox.publish", trace.SpanKindProducer)
	defer span.End()
	record := &kgo.Record{Topic: topic, Key: []byte(m.Event.Loan.String()), Value: b}
	if p := traceParent(c); p != "" {
		record.Headers = []kgo.RecordHeader{{Key: "traceparent", Value: []byte(p)}}
	}
	err = k.ProduceSync(c, record).FirstErr()
	if err != nil {
		return err
	}
	_, err = a.DB.Exec(c, "UPDATE outbox SET published_at=clock_timestamp() WHERE id=$1 AND attempts=$2", m.Delivery, attempt)
	return err
}
func (a App) consume(c context.Context, r *kgo.Record) error {
	var parent string
	for _, h := range r.Headers {
		if h.Key == "traceparent" {
			parent = string(h.Value)
			break
		}
	}
	c, span := messageSpan(c, parent, "command.consume", trace.SpanKindConsumer)
	defer span.End()
	var m Message
	reason := "INVALID_JSON"
	if json.Unmarshal(r.Value, &m) == nil {
		if m.Delivery > 0 && m.Event.Valid() && m.Hash == hash(m.Event) {
			return a.Process(c, m)
		}
		reason = "INVALID_ENVELOPE"
	}
	sum := sha256.Sum256(r.Value)
	// Never persist untrusted record bytes or attribute them to a command.
	_, err := a.DB.Exec(c, `WITH saved AS (
		INSERT INTO broker_quarantine(topic,partition_id,record_offset,value_sha256,reason)
		VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING RETURNING *)
		SELECT append_audit('worker','QUARANTINED',NULL,
			concat(topic,':',partition_id,':',record_offset,':',reason,':',encode(value_sha256,'hex')))
		FROM saved`, r.Topic, r.Partition, r.Offset, sum[:], reason)
	if err == nil {
		slog.Warn("quarantined", "topic", r.Topic, "partition", r.Partition, "offset", r.Offset, "reason", reason)
	}
	return err
}

func (a App) Run(c context.Context, k *kgo.Client, worker bool) {
	for c.Err() == nil {
		if !worker {
			err := a.Publish(c, k)
			if errors.Is(err, pgx.ErrNoRows) {
				time.Sleep(100 * time.Millisecond)
			} else if err != nil {
				slog.Error("publish", "error", err)
				time.Sleep(time.Second)
			}
			continue
		}
		f := k.PollRecords(c, 1)
		if err := f.Err(); err != nil {
			slog.Error("poll", "error", err)
			time.Sleep(time.Second)
		}
		for _, r := range f.Records() {
			for c.Err() == nil {
				err := a.consume(c, r)
				if err == nil {
					err = k.CommitRecords(c, r)
				}
				if err == nil {
					slog.Info("durable", "topic", r.Topic, "partition", r.Partition, "offset", r.Offset)
					break
				}
				slog.Error("offset held", "error", err, "offset", r.Offset)
				time.Sleep(time.Second)
			}
		}
		k.AllowRebalance()
	}
}
