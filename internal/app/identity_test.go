package app

import (
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"testing"
)

func TestRequireNamedOperators(t *testing.T) {
	for _, role := range []string{"VIEWER", "WRITER", "OPERATOR"} {
		t.Setenv(role+"_TOKEN", uuid.NewString())
	}
	t.Setenv("REQUIRE_NAMED_OPERATORS", "true")
	t.Setenv("OPERATOR_ACCOUNTS", "")
	func() {
		defer func() {
			if recover() == nil {
				t.Fatal("accepted shared token fallback")
			}
		}()
		App{}.Routes(gin.New())
	}()
	t.Setenv("OPERATOR_ACCOUNTS", `{"account1":"`+uuid.NewString()+`"}`)
	App{}.Routes(gin.New())
}
