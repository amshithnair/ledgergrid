-- +goose Up
CREATE TABLE broker_quarantine (
    topic text NOT NULL,
    partition_id integer NOT NULL,
    record_offset bigint NOT NULL,
    value_sha256 bytea NOT NULL CHECK (octet_length(value_sha256)=32),
    reason text NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(topic, partition_id, record_offset, value_sha256)
);
GRANT SELECT, INSERT ON broker_quarantine TO lg_runtime;
