package main

import (
	"github.com/google/uuid"
	"github.com/stretchr/testify/mock"
	"go.temporal.io/sdk/testsuite"
	"testing"
	"time"
)

func TestOrchestration(t *testing.T) {
	for _, status := range []string{"APPLIED", "REJECTED", "DLQ"} {
		t.Run(status, func(t *testing.T) {
			var suite testsuite.WorkflowTestSuite
			env := suite.NewTestWorkflowEnvironment()
			a := &Activities{}
			env.RegisterActivity(a)
			input := Input{uuid.UUID{1}, time.Unix(0, 0).UTC()}
			env.OnActivity(a.Import, mock.Anything, input).Return(nil).Once()
			for step := 0; step < 5; step++ {
				env.OnActivity(a.Submit, mock.Anything, input, step).Return(nil).Once()
				env.OnActivity(a.Status, mock.Anything, input, step).Return("ACCEPTED", nil).Once()
				env.OnActivity(a.Status, mock.Anything, input, step).Return(status, nil).Once()
				if status != "APPLIED" {
					break
				}
			}
			if status == "APPLIED" {
				env.OnActivity(a.Reconcile, mock.Anything, input).Return(Result{input.Loan, input.id("run"), 3}, nil).Once()
			}
			env.ExecuteWorkflow(Lifecycle, input)
			if !env.IsWorkflowCompleted() || (env.GetWorkflowError() == nil) != (status == "APPLIED") {
				t.Fatal(env.GetWorkflowError())
			}
			env.AssertExpectations(t)
		})
	}
}
