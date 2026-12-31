-- +goose Up
ALTER TABLE replay_requests ADD COLUMN request_id uuid;
CREATE INDEX ON replay_requests(request_id) WHERE request_id IS NOT NULL;

-- +goose Down
DROP INDEX replay_requests_request_id_idx;
ALTER TABLE replay_requests DROP COLUMN request_id;
