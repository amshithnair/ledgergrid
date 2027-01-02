package app

import (
	"context"
	"go.opentelemetry.io/otel"
	sdk "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/sdk/trace/tracetest"
	"go.opentelemetry.io/otel/trace"
	"testing"
)

func TestDeliveryTrace(t *testing.T) {
	exporter := tracetest.NewInMemoryExporter()
	provider := sdk.NewTracerProvider(sdk.WithSyncer(exporter), sdk.WithSampler(sdk.AlwaysSample()))
	previous := otel.GetTracerProvider()
	defer otel.SetTracerProvider(previous)
	otel.SetTracerProvider(provider)
	c := context.Background()
	api, s := provider.Tracer("test").Start(c, "api")
	producer, p := messageSpan(c, traceParent(api), "publish", trace.SpanKindProducer)
	_, worker := messageSpan(c, traceParent(producer), "consume", trace.SpanKindConsumer)
	worker.End()
	p.End()
	s.End()
	spans := exporter.GetSpans()
	if len(spans) != 3 || spans[0].Parent.SpanID() != spans[1].SpanContext.SpanID() || spans[1].Parent.SpanID() != spans[2].SpanContext.SpanID() || spans[0].SpanContext.TraceID() != spans[2].SpanContext.TraceID() {
		t.Fatal("disconnected delivery trace")
	}
}
