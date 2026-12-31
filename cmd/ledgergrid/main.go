package main

import (
	"context"
	"github.com/amshithnair/ledgergrid/internal/app"
	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"
	"github.com/twmb/franz-go/pkg/kgo"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"regexp"
	"syscall"
	"time"
)

func check(err error) {
	if err != nil {
		slog.Error("startup", "error", err)
		os.Exit(1)
	}
}
func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, nil)))
	if len(os.Args) != 2 {
		panic("expected mode")
	}
	mode := os.Args[1]
	if mode == "probe" {
		r, err := (&http.Client{Timeout: 3 * time.Second}).Get("http://127.0.0.1:8080/health/ready")
		if err != nil || r.StatusCode != 200 {
			os.Exit(1)
		}
		return
	}
	c, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if os.Getenv("PGHOST") == "" || os.Getenv("PGPASSWORD") == "" {
		panic("missing DB configuration")
	}
	db, err := pgxpool.New(c, "sslmode=disable")
	check(err)
	defer db.Close()
	if mode == "migrate" {
		p := os.Getenv("APP_PASSWORD")
		if !regexp.MustCompile("^[A-Za-z0-9]{32,128}$").MatchString(p) {
			panic("invalid APP_PASSWORD")
		}
		sql := stdlib.OpenDBFromPool(db)
		defer sql.Close()
		check(goose.SetDialect("postgres"))
		check(goose.Up(sql, "migrations"))
		_, err = db.Exec(c, "ALTER ROLE lg_runtime PASSWORD '"+p+"'")
		check(err)
		return
	}
	a := app.App{DB: db}
	stopTracing, err := app.StartTracing(c, mode)
	check(err)
	defer stopTracing()
	gin.SetMode(gin.ReleaseMode)
	r := gin.New()
	r.Use(gin.Recovery())
	var k *kgo.Client
	var metrics *http.Server
	stopped := make(chan struct{})
	switch mode {
	case "api":
		a.Routes(r)
		mux := http.NewServeMux()
		observer, err := kgo.NewClient(kgo.SeedBrokers(os.Getenv("BROKER")))
		check(err)
		defer observer.Close()
		mux.HandleFunc("GET /metrics", a.MetricsWithLag(observer))
		metrics = &http.Server{Addr: ":9090", Handler: mux, ReadHeaderTimeout: 5 * time.Second}
		go serve(metrics)
	case "publisher", "worker":
		if os.Getenv("BROKER") == "" {
			panic("missing broker")
		}
		opts := []kgo.Opt{kgo.SeedBrokers(os.Getenv("BROKER")), kgo.AllowAutoTopicCreation(), kgo.RequiredAcks(kgo.AllISRAcks()), kgo.RecordDeliveryTimeout(12 * time.Second)}
		if mode == "worker" {
			opts = append(opts, kgo.ConsumerGroup("ledgergrid-v1"), kgo.ConsumeTopics("ledgergrid.commands.v1"), kgo.DisableAutoCommit(), kgo.BlockRebalanceOnPoll())
		}
		k, err = kgo.NewClient(opts...)
		check(err)
		go func() {
			defer close(stopped)
			a.Run(c, k, mode == "worker")
			k.CloseAllowingRebalance()
		}()
	default:
		panic("unknown mode")
	}
	r.GET("/health/live", func(g *gin.Context) { g.Status(200) })
	r.GET("/health/ready", func(g *gin.Context) {
		ctx, cancel := context.WithTimeout(g.Request.Context(), 2*time.Second)
		defer cancel()
		if c.Err() != nil || db.Ping(ctx) != nil || k != nil && k.Ping(ctx) != nil {
			g.Status(503)
			return
		}
		g.Status(200)
	})
	srv := http.Server{Addr: ":8080", Handler: r, ReadTimeout: 10 * time.Second, WriteTimeout: 30 * time.Second}
	go serve(&srv)
	<-c.Done()
	shutdown, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	defer cancel()
	check(srv.Shutdown(shutdown))
	if metrics != nil {
		check(metrics.Shutdown(shutdown))
	}
	if k != nil {
		select {
		case <-stopped:
		case <-shutdown.Done():
			check(shutdown.Err())
		}
	}
	slog.Info("shutdown complete", "mode", mode)
}

func serve(s *http.Server) {
	if err := s.ListenAndServe(); err != http.ErrServerClosed {
		check(err)
	}
}
