-- +goose Up
CREATE ROLE lg_runtime LOGIN;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
CREATE TABLE loans(
 loan_id uuid PRIMARY KEY, currency text NOT NULL CHECK(currency IN ('INR','USD')),
 principal_minor bigint NOT NULL CHECK(principal_minor>0),
 outstanding_minor bigint NOT NULL CHECK(outstanding_minor BETWEEN 0 AND principal_minor),
 status text NOT NULL CHECK(status IN ('ACQUIRED','APPROVED','FUNDED','CLOSED')),
 version bigint NOT NULL CHECK(version>0), updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK((status='FUNDED')=(outstanding_minor>0))
);
CREATE TABLE commands(
 event_id uuid PRIMARY KEY, source text NOT NULL, idem text NOT NULL, payload_hash text NOT NULL,
 loan_id uuid NOT NULL, event_type text NOT NULL, business_ref text NOT NULL, payload jsonb NOT NULL,
 status text NOT NULL DEFAULT 'ACCEPTED' CHECK(status IN ('ACCEPTED','RETRY','DLQ','APPLIED','DUPLICATE','REJECTED')),
 attempts int NOT NULL DEFAULT 0, generation int NOT NULL DEFAULT 0, reason text NOT NULL DEFAULT '',
 accepted_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(source,idem)
);
CREATE INDEX ON commands(loan_id);
CREATE INDEX ON commands(status);
CREATE TABLE outbox(
 id bigserial PRIMARY KEY, event_id uuid NOT NULL REFERENCES commands, topic text NOT NULL DEFAULT 'ledgergrid.commands.v1',
 due timestamptz NOT NULL DEFAULT now(), lease_until timestamptz, attempts int NOT NULL DEFAULT 0,
 published_at timestamptz
);
CREATE INDEX ON outbox(due) WHERE published_at IS NULL;
CREATE TABLE processed_events(event_id uuid PRIMARY KEY REFERENCES commands,outcome text NOT NULL CHECK(outcome IN ('APPLIED','DUPLICATE','REJECTED')),processed_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE business_operations(source text,event_type text,business_ref text,semantic_hash text NOT NULL,event_id uuid UNIQUE NOT NULL REFERENCES commands,PRIMARY KEY(source,event_type,business_ref));
CREATE TABLE journal_transactions(
 event_id uuid PRIMARY KEY REFERENCES business_operations(event_id), loan_id uuid NOT NULL REFERENCES loans,
 event_type text NOT NULL CHECK(event_type IN ('LOAN_FUNDED','REPAYMENT_POSTED')),
 source text NOT NULL,business_ref text NOT NULL, currency text NOT NULL CHECK(currency IN ('USD','INR')),
 amount_minor bigint NOT NULL CHECK(amount_minor>0), created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(source,event_type,business_ref)
);
CREATE INDEX ON journal_transactions(loan_id);
CREATE VIEW journal_entries AS
SELECT j.*,side, CASE WHEN (event_type='LOAN_FUNDED')=(side='DEBIT') THEN 'LoanReceivable' ELSE 'CashClearing' END account
FROM journal_transactions j CROSS JOIN (VALUES ('DEBIT'),('CREDIT')) legs(side);
CREATE TABLE audit_heads(id boolean PRIMARY KEY CHECK(id),seq bigint NOT NULL,digest bytea NOT NULL);
INSERT INTO audit_heads VALUES(true,0,decode(repeat('00',32),'hex'));
CREATE TABLE audit_events(seq bigint PRIMARY KEY,body jsonb NOT NULL,prev bytea NOT NULL,digest bytea NOT NULL);
-- +goose StatementBegin
CREATE FUNCTION append_audit(actor text,action text,eid uuid,detail text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE h audit_heads; b jsonb; d bytea;
BEGIN
 SELECT * INTO STRICT h FROM audit_heads FOR UPDATE;
 b=jsonb_build_object('v',1,'seq',h.seq+1,'actor',actor,'event_id',eid,'action',action,'detail',detail,'at',clock_timestamp() AT TIME ZONE 'UTC');
 d=sha256(h.digest||int4send(octet_length(b::text))||convert_to(b::text,'UTF8'));
 INSERT INTO audit_events VALUES(h.seq+1,b,h.digest,d);
 UPDATE audit_heads SET seq=h.seq+1,digest=d;
END $$;
-- +goose StatementEnd
REVOKE ALL ON FUNCTION append_audit FROM PUBLIC;
GRANT EXECUTE ON FUNCTION append_audit TO lg_runtime;
CREATE TABLE replay_requests(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),event_id uuid NOT NULL REFERENCES commands,reason text NOT NULL,created_at timestamptz DEFAULT now());
GRANT SELECT ON ALL TABLES IN SCHEMA public TO lg_runtime;
GRANT INSERT ON commands,outbox,processed_events,business_operations,journal_transactions,replay_requests,loans TO lg_runtime;
GRANT UPDATE ON loans,outbox TO lg_runtime;
GRANT UPDATE(status,attempts,generation,reason,updated_at) ON commands TO lg_runtime;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO lg_runtime;
