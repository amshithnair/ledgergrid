-- +goose Up
ALTER TABLE replay_requests ADD COLUMN actor text;
-- +goose Down
ALTER TABLE replay_requests DROP COLUMN actor;
