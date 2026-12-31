package app

import "testing"

func TestAccessClaims(t *testing.T) {
	for _, tc := range []struct {
		claims accessClaims
		want   string
	}{
		{accessClaims{"app", "access", []string{"OPERATOR"}}, "OPERATOR"},
		{accessClaims{"other", "access", []string{"OPERATOR"}}, ""},
		{accessClaims{"app", "id", []string{"WRITER"}}, ""},
		{accessClaims{"app", "access", []string{"WRITER", "OPERATOR"}}, ""},
		{accessClaims{"app", "access", nil}, ""},
	} {
		if got := tc.claims.role("app"); got != tc.want {
			t.Fatalf("role %q, want %q", got, tc.want)
		}
	}
}
