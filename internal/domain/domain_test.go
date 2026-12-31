package domain

import (
	"encoding/json"
	"github.com/google/uuid"
	"math"
	"testing"
	"time"
)

func FuzzRepayment(f *testing.F) {
	for _, amount := range []int64{math.MinInt64, -1, 0, 1, 99, 100, 101, math.MaxInt64} {
		f.Add(int64(100), amount, int64(3))
	}
	f.Add(int64(math.MaxInt64), int64(math.MaxInt64), int64(3))
	f.Add(int64(1), int64(1), int64(math.MaxInt64))
	f.Fuzz(func(t *testing.T, outstanding, amount, version int64) {
		if outstanding <= 0 || version < 3 {
			t.Skip()
		}
		before := State{"FUNDED", "INR", outstanding, outstanding, version}
		event := Event{uuid.UUID{1}, 1, "test", "REPAYMENT_POSTED", uuid.UUID{2}, "a", "INR", amount, &version, time.Unix(0, 0)}
		after, reason := before.Apply(event)
		if amount <= 0 || amount > outstanding || version == math.MaxInt64 {
			if reason == "" || after != before {
				t.Fatalf("unsafe repayment accepted: %+v %q", after, reason)
			}
			return
		}
		want := before
		want.Outstanding -= amount
		want.Version++
		if want.Outstanding == 0 {
			want.Status = "CLOSED"
		}
		if reason != "" || after != want {
			t.Fatalf("got %+v %q, want %+v", after, reason, want)
		}
	})
}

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
