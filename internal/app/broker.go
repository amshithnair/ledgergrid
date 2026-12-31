package app

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/jackc/pgx/v5"
	"github.com/twmb/franz-go/pkg/kgo"
	"log/slog"
	"time"
)

func (a App) Publish(c context.Context, k *kgo.Client) error {
	var m Message
	var topic string
	var attempt int
	err := a.DB.QueryRow(c, `WITH claim AS (
UPDATE outbox SET attempts=attempts+1,lease_until=clock_timestamp()+interval '15 seconds'
WHERE id=(SELECT id FROM outbox WHERE published_at IS NULL AND due<=now() AND (lease_until IS NULL OR lease_until<now()) ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED)
RETURNING *)
SELECT id,topic,claim.attempts,payload,payload_hash FROM claim JOIN commands USING(event_id)`).Scan(&m.Delivery, &topic, &attempt, &m.Event, &m.Hash)
	if err != nil {
		return err
	}
	b, err := json.Marshal(m)
	if err != nil {
		return err
	}
	err = k.ProduceSync(c, &kgo.Record{Topic: topic, Key: []byte(m.Event.Loan.String()), Value: b}).FirstErr()
	if err != nil {
		return err
	}
	_, err = a.DB.Exec(c, "UPDATE outbox SET published_at=clock_timestamp() WHERE id=$1 AND attempts=$2", m.Delivery, attempt)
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
			var m Message
			for c.Err() == nil {
				err := json.Unmarshal(r.Value, &m)
				if err == nil {
					err = a.Process(c, m)
				}
				if err == nil {
					err = k.CommitRecords(c, r)
				}
				if err == nil {
					slog.Info("durable", "event_id", m.Event.ID)
					break
				}
				slog.Error("offset held", "error", err, "offset", r.Offset)
				time.Sleep(time.Second)
			}
		}
		k.AllowRebalance()
	}
}
