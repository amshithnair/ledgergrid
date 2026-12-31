// Command workflow runs the local synthetic loan orchestrator.
package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"time"

	"github.com/amshithnair/ledgergrid/internal/domain"
	"github.com/google/uuid"
	enum "go.temporal.io/api/enums/v1"
	"go.temporal.io/sdk/client"
	"go.temporal.io/sdk/temporal"
	"go.temporal.io/sdk/worker"
	"go.temporal.io/sdk/workflow"
)

const queue = "ledgergrid-lifecycle-v1"

type Input struct {
	Loan  uuid.UUID
	Start time.Time
}
type Result struct {
	Loan, Run uuid.UUID
	Matched   int
}

func (i Input) id(name string) uuid.UUID { return uuid.NewSHA1(i.Loan, []byte(name)) }
func (i Input) source() string           { return "workflow-" + i.Loan.String() }

func Lifecycle(ctx workflow.Context, i Input) (Result, error) {
	ctx = workflow.WithActivityOptions(ctx, workflow.ActivityOptions{
		StartToCloseTimeout: 10 * time.Second, ScheduleToCloseTimeout: 2 * time.Minute,
		RetryPolicy: &temporal.RetryPolicy{InitialInterval: time.Second, MaximumInterval: 8 * time.Second, MaximumAttempts: 10}})
	var a *Activities
	var result Result
	if err := workflow.ExecuteActivity(ctx, a.Import, i).Get(ctx, nil); err != nil {
		return result, err
	}
	for step := 0; step < 5; step++ {
		if err := workflow.ExecuteActivity(ctx, a.Submit, i, step).Get(ctx, nil); err != nil {
			return result, err
		}
		for poll := 0; ; poll++ {
			var status string
			if err := workflow.ExecuteActivity(ctx, a.Status, i, step).Get(ctx, &status); err != nil {
				return result, err
			}
			if status == "APPLIED" {
				break
			}
			if status != "ACCEPTED" && status != "RETRY" || poll >= 60 {
				return result, temporal.NewNonRetryableApplicationError("command requires review: "+status, "Review", nil)
			}
			if err := workflow.Sleep(ctx, time.Second); err != nil {
				return result, err
			}
		}
	}
	err := workflow.ExecuteActivity(ctx, a.Reconcile, i).Get(ctx, &result)
	return result, err
}

// Credentials remain in activity process memory, outside workflow histories.
type Activities struct{ writer, operator string }

func call(c context.Context, token, path string, in, out any) error {
	method := "GET"
	var data []byte
	var err error
	if in != nil {
		method = "POST"
		data, err = json.Marshal(in)
		if err != nil {
			return err
		}
	}
	req, err := http.NewRequestWithContext(c, method, "http://127.0.0.1:18080/api/v1/"+path, bytes.NewReader(data))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	if e, ok := in.(domain.Event); ok {
		req.Header.Set("Idempotency-Key", e.ID.String())
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode >= 400 && res.StatusCode < 500 {
		return temporal.NewNonRetryableApplicationError(res.Status, "API", nil)
	}
	if res.StatusCode != 200 && res.StatusCode != 202 {
		return errors.New(res.Status)
	}
	if out != nil {
		return json.NewDecoder(res.Body).Decode(out)
	}
	return nil
}
func (a *Activities) Import(c context.Context, i Input) error {
	records := []map[string]any{}
	for _, item := range []struct {
		ref, kind string
		amount    int64
	}{{"fund", "LOAN_FUNDED", 100}, {"first", "REPAYMENT_POSTED", 40}, {"last", "REPAYMENT_POSTED", 60}} {
		records = append(records, map[string]any{"loan_id": i.Loan, "external_ref": item.ref, "event_type": item.kind, "currency": "INR", "amount_minor": item.amount})
	}
	return call(c, a.operator, "reconciliation/batches", map[string]any{"batch_id": i.id("batch"), "source": i.source(), "records": records}, nil)
}
func (i Input) eventID(step int) uuid.UUID { return i.id(fmt.Sprint(step)) }
func (a *Activities) Submit(c context.Context, i Input, step int) error {
	steps := []struct {
		kind, ref string
		amount    int64
	}{{"LOAN_ACQUIRED", "orig", 100}, {"LOAN_APPROVED", "approval", 0}, {"LOAN_FUNDED", "fund", 100}, {"REPAYMENT_POSTED", "first", 40}, {"REPAYMENT_POSTED", "last", 60}}
	if step < 0 || step >= len(steps) {
		return temporal.NewNonRetryableApplicationError("invalid step", "Input", nil)
	}
	s := steps[step]
	version := int64(step)
	return call(c, a.writer, "events", domain.Event{ID: i.eventID(step), Schema: 1, Loan: i.Loan, Type: s.kind, Ref: s.ref, Amount: s.amount, Currency: "INR", Source: i.source(), At: i.Start, Version: &version}, nil)
}
func (a *Activities) Status(c context.Context, i Input, step int) (string, error) {
	var event struct{ Status string }
	err := call(c, a.writer, "events/"+i.eventID(step).String(), nil, &event)
	return event.Status, err
}
func (a *Activities) Reconcile(c context.Context, i Input) (Result, error) {
	r := Result{Loan: i.Loan, Run: i.id("run")}
	if err := call(c, a.operator, "reconciliation/runs", map[string]any{"batch_id": i.id("batch"), "run_id": r.Run}, nil); err != nil {
		return r, err
	}
	var run struct {
		Matched    int
		Exceptions []json.RawMessage
	}
	if err := call(c, a.operator, "reconciliation/runs/"+r.Run.String(), nil, &run); err != nil {
		return r, err
	}
	r.Matched = run.Matched
	if run.Matched != 3 || len(run.Exceptions) != 0 {
		return r, temporal.NewNonRetryableApplicationError("manifest mismatch", "Review", nil)
	}
	var loan struct{ Status string }
	if err := call(c, a.writer, "loans/"+i.Loan.String(), nil, &loan); err != nil {
		return r, err
	}
	if loan.Status != "CLOSED" {
		return r, temporal.NewNonRetryableApplicationError("loan open", "Review", nil)
	}
	return r, nil
}
func main() {
	c, err := client.Dial(client.Options{HostPort: "127.0.0.1:17233"})
	if err != nil {
		log.Fatal(err)
	}
	defer c.Close()
	a := &Activities{os.Getenv("WRITER_TOKEN"), os.Getenv("OPERATOR_TOKEN")}
	if len(a.writer) < 32 || len(a.operator) < 32 {
		log.Fatal("missing activity credentials")
	}
	w := worker.New(c, queue, worker.Options{})
	w.RegisterWorkflow(Lifecycle)
	w.RegisterActivity(a)
	if err = w.Start(); err != nil {
		log.Fatal(err)
	}
	defer w.Stop()
	if len(os.Args) > 1 && os.Args[1] == "worker" {
		<-worker.InterruptCh()
		return
	}
	i := Input{Loan: uuid.New(), Start: time.Now().UTC()}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	defer cancel()
	run, err := c.ExecuteWorkflow(ctx, client.StartWorkflowOptions{ID: i.source(), TaskQueue: queue, WorkflowIDReusePolicy: enum.WORKFLOW_ID_REUSE_POLICY_REJECT_DUPLICATE}, Lifecycle, i)
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println("Workflow", run.GetID(), run.GetRunID())
	var result Result
	if err = run.Get(ctx, &result); err != nil {
		log.Fatal(err)
	}
	fmt.Printf("CLOSED %+v\n", result)
}
