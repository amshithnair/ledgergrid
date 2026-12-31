package app

import (
	"context"
	"fmt"
	"github.com/gin-gonic/gin"
	"github.com/twmb/franz-go/pkg/kadm"
	"github.com/twmb/franz-go/pkg/kgo"
	"net/http"
	"time"
)

// Count only cohorts whose full deadline has elapsed. Pending commands stay in
// the denominator until known to be rejected. No observations means no ratio.
const overview = `WITH cohort AS (
 SELECT *, extract(epoch FROM updated_at-accepted_at) latency,
 accepted_at<=now()-interval '60 seconds' AND status<>'REJECTED' eligible,
 status IN ('APPLIED','DUPLICATE') success FROM commands
), recent AS (
 SELECT DISTINCT ON (batch_id) exceptions FROM reconciliation_runs ORDER BY batch_id,as_of DESC
)
SELECT count(*) accepted,
 count(*) FILTER(WHERE eligible) due,
 count(*) FILTER(WHERE eligible AND success AND latency<=60) on_time,
 count(*) FILTER(WHERE status='DLQ') dead_letters,
 count(*) FILTER(WHERE status='RETRY') retrying,
 count(*) FILTER(WHERE status IN ('ACCEPTED','RETRY')) pending,
 coalesce(max(extract(epoch FROM now()-accepted_at)) FILTER(WHERE status IN ('ACCEPTED','RETRY')),0) oldest_pending_seconds,
 percentile_cont(0.95) WITHIN GROUP(ORDER BY latency) FILTER(WHERE success) p95_seconds,
 (SELECT count(*) FROM outbox WHERE published_at IS NULL) outbox_pending,
 (SELECT coalesce(max(extract(epoch FROM now()-due)),0) FROM outbox WHERE published_at IS NULL AND due<=now()) oldest_due_seconds,
 (SELECT count(*) FROM broker_quarantine) quarantined_total,
 (SELECT count(*) FROM audit_events WHERE body->>'action'='RETRY') retries_total,
 (SELECT coalesce(sum(jsonb_array_length(exceptions)),0) FROM recent) discrepancies
FROM cohort`

func (a App) Stats(c context.Context) (map[string]*float64, error) {
	var values map[string]*float64
	err := a.DB.QueryRow(c, "SELECT row_to_json(x) FROM ("+overview+") x").Scan(&values)
	return values, err
}
func (a App) MetricsWithLag(k *kgo.Client) http.HandlerFunc {
	admin := kadm.NewClient(k)
	return func(w http.ResponseWriter, r *http.Request) {
		c, cancel := context.WithTimeout(r.Context(), 3*time.Second)
		defer cancel()
		values, err := a.Stats(c)
		if err != nil {
			http.Error(w, "database unavailable", 503)
			return
		}
		w.Header().Set("Content-Type", "text/plain; version=0.0.4")
		for name, v := range values {
			if v != nil {
				fmt.Fprintf(w, "ledgergrid_%s %g\n", name, *v)
			}
		}
		groups, err := admin.Lag(c, "ledgergrid-v1")
		group, found := groups["ledgergrid-v1"]
		partitions := group.Lag["ledgergrid.commands.v1"]
		valid := err == nil && found && group.Error() == nil && len(partitions) > 0
		var lag int64
		for _, p := range partitions {
			if p.Err != nil || p.Lag < 0 {
				valid = false
				break
			}
			lag += p.Lag
		}
		if !valid {
			fmt.Fprintln(w, "ledgergrid_kafka_lag_available 0")
			return
		}
		fmt.Fprintf(w, "ledgergrid_kafka_lag_available 1\nledgergrid_kafka_lag_records %d\n", lag)
	}
}
func (a App) Overview(g *gin.Context) {
	values, err := a.Stats(g.Request.Context())
	if err != nil {
		result(g, err, nil)
		return
	}
	g.JSON(200, values)
}
