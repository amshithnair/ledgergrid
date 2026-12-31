package app

import (
	"context"
	"net/http"
	"os"
	"time"

	"github.com/gin-gonic/gin"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/codes"
	"go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp"
	"go.opentelemetry.io/otel/propagation"
	"go.opentelemetry.io/otel/sdk/resource"
	sdk "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/trace"
)

func StartTracing(c context.Context, mode string) (func(), error) {
	if os.Getenv("OTEL_EXPORTER_OTLP_ENDPOINT") == "" && os.Getenv("OTEL_EXPORTER_OTLP_TRACES_ENDPOINT") == "" {
		return func() {}, nil
	}
	exporter, err := otlptracehttp.New(c)
	if err != nil {
		return nil, err
	}
	provider := sdk.NewTracerProvider(sdk.WithBatcher(exporter), sdk.WithResource(resource.NewSchemaless(attribute.String("service.name", "ledgergrid-"+mode))))
	otel.SetTracerProvider(provider)
	return func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = provider.Shutdown(ctx)
	}, nil
}

func traceParent(c context.Context) string {
	carrier := propagation.MapCarrier{}
	propagation.TraceContext{}.Inject(c, carrier)
	return carrier.Get("traceparent")
}

func traceRequest(g *gin.Context) {
	c := propagation.TraceContext{}.Extract(g.Request.Context(), propagation.HeaderCarrier(g.Request.Header))
	c, s := otel.Tracer("ledgergrid").Start(c, g.Request.Method+" "+g.FullPath(), trace.WithSpanKind(trace.SpanKindServer))
	defer s.End()
	g.Request = g.Request.WithContext(c)
	g.Next()
	s.SetAttributes(attribute.String("request.id", g.GetString("id")), attribute.Int("http.response.status_code", g.Writer.Status()))
	if g.Writer.Status() >= http.StatusInternalServerError {
		s.SetStatus(codes.Error, "request failed")
	}
}

func messageSpan(c context.Context, parent, name string, kind trace.SpanKind) (context.Context, trace.Span) {
	c = propagation.TraceContext{}.Extract(c, propagation.MapCarrier{"traceparent": parent})
	return otel.Tracer("ledgergrid").Start(c, name, trace.WithSpanKind(kind))
}
