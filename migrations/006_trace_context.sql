-- +goose Up
ALTER TABLE outbox ADD COLUMN traceparent varchar(128);
-- +goose Down
ALTER TABLE outbox DROP COLUMN traceparent;
