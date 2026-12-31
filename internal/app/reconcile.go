package app

import (
	"errors"
	"github.com/amshithnair/ledgergrid/internal/domain"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"time"
)

type Record struct {
	Ref      string    `json:"external_ref"`
	Loan     uuid.UUID `json:"loan_id"`
	Type     string    `json:"event_type"`
	Amount   int64     `json:"amount_minor"`
	Currency string    `json:"currency"`
}
type Batch struct {
	ID      uuid.UUID `json:"batch_id"`
	Source  string    `json:"source"`
	Records []Record  `json:"records"`
}

func (b Batch) valid() bool {
	if b.ID == uuid.Nil || !domain.Identifier.MatchString(b.Source) || len(b.Records) == 0 {
		return false
	}
	seen := map[string]bool{}
	for _, r := range b.Records {
		if seen[r.Ref] || !domain.Identifier.MatchString(r.Ref) || r.Loan == uuid.Nil || r.Amount <= 0 || !domain.Currency(r.Currency) || r.Type != "LOAN_FUNDED" && r.Type != "REPAYMENT_POSTED" {
			return false
		}
		seen[r.Ref] = true
	}
	return true
}
func (a App) importBatch(g *gin.Context) {
	var b Batch
	if !decode(g, &b) || !b.valid() {
		fail(g, 422, "INVALID_BATCH")
		return
	}
	c := g.Request.Context()
	err := pgx.BeginFunc(c, a.DB, func(t pgx.Tx) error {
		r, err := t.Exec(c, "INSERT INTO expected_batches(batch_id,source,manifest_hash,records) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING", b.ID, b.Source, hash(b), b.Records)
		if err != nil {
			return err
		}
		if r.RowsAffected() == 0 {
			var stored string
			if err = t.QueryRow(c, "SELECT manifest_hash FROM expected_batches WHERE batch_id=$1", b.ID).Scan(&stored); err != nil {
				return err
			}
			if stored == hash(b) {
				return nil
			}
			return conflict
		}
		_, err = t.Exec(c, "SELECT append_audit($1,'IMPORT',NULL,$2)", g.GetString("actor"), b.ID.String()+"/"+hash(b))
		return err
	})
	result(g, err, gin.H{"batch_id": b.ID})
}
func (a App) reconcile(g *gin.Context) {
	var b struct {
		ID  uuid.UUID `json:"batch_id"`
		Run uuid.UUID `json:"run_id"`
	}
	if !decode(g, &b) || b.ID == uuid.Nil {
		fail(g, 422, "INVALID_BATCH")
		return
	}
	id := b.Run
	if id == uuid.Nil {
		id = uuid.New()
	}
	c := g.Request.Context()
	var err error
	for attempt := 0; attempt < 5; attempt++ {
		err = pgx.BeginTxFunc(c, a.DB, pgx.TxOptions{IsoLevel: pgx.RepeatableRead}, func(t pgx.Tx) error {
			tag, err := t.Exec(c, `WITH b AS (SELECT * FROM expected_batches WHERE batch_id=$1),
expected AS (SELECT x.* FROM b,jsonb_to_recordset(records) x(external_ref text,loan_id uuid,event_type text,currency text,amount_minor bigint)),
actual AS (SELECT j.* FROM journal_transactions j JOIN b USING(source)),
diff AS (SELECT coalesce(e.external_ref,j.business_ref) ref,to_jsonb(e) expected,to_jsonb(j) observed,
CASE WHEN e.external_ref IS NULL THEN 'UNEXPECTED'
WHEN j.event_id IS NULL THEN CASE WHEN EXISTS(SELECT FROM commands c JOIN b USING(source) WHERE c.business_ref=e.external_ref AND c.event_type=e.event_type AND status IN ('ACCEPTED','RETRY')) THEN 'PENDING' ELSE 'MISSING' END
WHEN j.event_type<>e.event_type THEN 'TYPE'
WHEN j.loan_id<>e.loan_id THEN 'LOAN'
WHEN j.currency<>e.currency THEN 'CURRENCY'
WHEN j.amount_minor<>e.amount_minor THEN 'AMOUNT' END category
FROM expected e FULL JOIN actual j ON e.external_ref=j.business_ref AND (
 e.event_type=j.event_type OR NOT EXISTS (
  SELECT FROM actual exact WHERE exact.business_ref=e.external_ref AND exact.event_type=e.event_type
 )
)
UNION ALL SELECT business_ref,NULL,to_jsonb(c.event_id),CASE WHEN status='DUPLICATE' THEN 'DUPLICATE' ELSE 'CONFLICT' END FROM commands c JOIN b USING(source) WHERE status='DUPLICATE' OR reason='REFERENCE_CONFLICT')
INSERT INTO reconciliation_runs(run_id,batch_id,matched,exceptions)
SELECT $2,batch_id,(SELECT count(*) FROM diff WHERE category IS NULL),coalesce((SELECT jsonb_agg(diff ORDER BY ref,category) FROM diff WHERE category IS NOT NULL),'[]') FROM b ON CONFLICT DO NOTHING`, b.ID, id)
			if err != nil {
				return err
			}
			if tag.RowsAffected() == 0 {
				var prior uuid.UUID
				if err = t.QueryRow(c, "SELECT batch_id FROM reconciliation_runs WHERE run_id=$1", id).Scan(&prior); err != nil {
					return err
				}
				if prior != b.ID {
					return conflict
				}
				return nil
			}
			_, err = t.Exec(c, "SELECT append_audit($1,'RUN',NULL,$2)", g.GetString("actor"), id.String())
			return err
		})
		var pe *pgconn.PgError
		if !errors.As(err, &pe) || pe.Code != "40001" {
			break
		}
		time.Sleep(time.Duration(1<<attempt) * 10 * time.Millisecond)
	}
	result(g, err, gin.H{"run_id": id})
}
