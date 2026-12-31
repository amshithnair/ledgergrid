package domain

import (
	"encoding/json"
	"github.com/google/uuid"
	"testing"
	"time"
)

func TestLifecycle(t *testing.T) {
	e := Event{uuid.UUID{1}, 1, "test", "LOAN_ACQUIRED", uuid.UUID{2}, "a", "USD", 100, nil, time.Unix(0, 0)}
	var s State
	step := func(kind string, n int64, want string) {
		t.Helper()
		e.Type = kind
		e.Amount = n
		next, r := s.Apply(e)
		if r != want || r != "" && next != s {
			t.Fatal(next, r)
		}
		s = next
	}
	step("LOAN_FUNDED", 100, "PREDECESSOR")
	step("LOAN_ACQUIRED", 100, "")
	step("LOAN_APPROVED", 0, "")
	step("LOAN_FUNDED", 90, "INVALID_FUNDING")
	step("LOAN_FUNDED", 100, "")
	e.Currency = "INR"
	step("REPAYMENT_POSTED", 10, "CURRENCY")
	e.Currency = "USD"
	step("REPAYMENT_POSTED", 0, "INVALID")
	step("REPAYMENT_POSTED", 101, "OVERPAYMENT")
	step("REPAYMENT_POSTED", 99, "")
	step("REPAYMENT_POSTED", 1, "")
	if s.Status != "CLOSED" || s.Outstanding != 0 || s.Version != 5 {
		t.Fatal(s)
	}
	step("REPAYMENT_POSTED", 1, "CLOSED")
	s.Version = 1<<63 - 1
	step("REPAYMENT_POSTED", 1, "OVERFLOW")
	if json.Unmarshal([]byte(`{"amount_minor":9223372036854775808}`), &e) == nil {
		t.Fatal("overflow")
	}
}
