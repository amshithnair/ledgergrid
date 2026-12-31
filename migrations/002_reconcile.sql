-- +goose Up
CREATE TABLE expected_batches(batch_id uuid PRIMARY KEY,source text NOT NULL,manifest_hash text NOT NULL,records jsonb NOT NULL,received_at timestamptz DEFAULT now());
CREATE TABLE reconciliation_runs(run_id uuid PRIMARY KEY,batch_id uuid NOT NULL REFERENCES expected_batches,as_of timestamptz DEFAULT now(),snapshot text DEFAULT pg_current_snapshot()::text,matched bigint NOT NULL,exceptions jsonb NOT NULL);
GRANT SELECT,INSERT ON expected_batches,reconciliation_runs TO lg_runtime;
