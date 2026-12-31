package domain

import (
	"github.com/google/uuid"
	"regexp"
	"time"
)

type Event struct {
	ID       uuid.UUID `json:"event_id"`
	Schema   int       `json:"schema_version"`
	Source   string    `json:"source"`
	Type     string    `json:"event_type"`
	Loan     uuid.UUID `json:"loan_id"`
	Ref      string    `json:"business_ref"`
	Currency string    `json:"currency"`
	Amount   int64     `json:"amount_minor,omitempty"`
	Version  *int64    `json:"expected_version,omitempty"`
	At       time.Time `json:"occurred_at"`
}

var Identifier = regexp.MustCompile("^[a-zA-Z0-9_.:-]{1,100}$")

func Currency(s string) bool    { return s == "INR" || s == "USD" }
func (e Event) Financial() bool { return e.Type == "LOAN_FUNDED" || e.Type == "REPAYMENT_POSTED" }
func (e Event) Valid() bool {
	if e.ID == uuid.Nil || e.Loan == uuid.Nil || e.Schema != 1 || e.At.IsZero() || !Identifier.MatchString(e.Source) || !Identifier.MatchString(e.Ref) || !Currency(e.Currency) || e.Version != nil && *e.Version < 0 {
		return false
	}
	if e.Type == "LOAN_APPROVED" {
		return e.Amount == 0
	}
	return (e.Financial() || e.Type == "LOAN_ACQUIRED") && e.Amount > 0
}

type State struct {
	Status, Currency                string
	Principal, Outstanding, Version int64
}

func (s State) Apply(e Event) (State, string) {
	if !e.Valid() {
		return s, "INVALID"
	}
	if s.Version > 0 && s.Currency != e.Currency {
		return s, "CURRENCY"
	}
	if e.Version != nil {
		if *e.Version < s.Version {
			return s, "STALE"
		}
		if *e.Version > s.Version {
			return s, "PREDECESSOR"
		}
	}
	if s.Version == 1<<63-1 {
		return s, "OVERFLOW"
	}
	switch e.Type {
	case "LOAN_ACQUIRED":
		if s.Status != "" {
			return s, "EXISTS"
		}
		s.Status = "ACQUIRED"
		s.Principal = e.Amount
		s.Currency = e.Currency
	case "LOAN_APPROVED":
		if s.Status == "" {
			return s, "PREDECESSOR"
		}
		if s.Status != "ACQUIRED" {
			return s, "TRANSITION"
		}
		s.Status = "APPROVED"
	case "LOAN_FUNDED":
		if s.Status == "" || s.Status == "ACQUIRED" {
			return s, "PREDECESSOR"
		}
		if s.Status != "APPROVED" || s.Principal != e.Amount {
			return s, "INVALID_FUNDING"
		}
		s.Status = "FUNDED"
		s.Outstanding = s.Principal
	case "REPAYMENT_POSTED":
		if s.Status == "CLOSED" {
			return s, "CLOSED"
		}
		if s.Status != "FUNDED" {
			return s, "PREDECESSOR"
		}
		if e.Amount > s.Outstanding {
			return s, "OVERPAYMENT"
		}
		s.Outstanding -= e.Amount
		if s.Outstanding == 0 {
			s.Status = "CLOSED"
		}
	}
	s.Version++
	return s, ""
}
