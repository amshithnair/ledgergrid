package main

import (
	"context"
	"crypto/tls"
	"github.com/amshithnair/ledgergrid/internal/app"
	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"
	"github.com/twmb/franz-go/pkg/kgo"
	"github.com/twmb/franz-go/pkg/sasl/scram"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"regexp"
	"strings"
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
	profile := os.Getenv("LEDGERGRID_PROFILE")
	if profile != "" && profile != "aws" {
		panic("unknown runtime profile")
	}
	dsn := "sslmode=disable"
	if profile == "aws" {
		if os.Getenv("PGSSLROOTCERT") == "" {
			panic("missing RDS CA bundle")
		}
		dsn = "sslmode=verify-full"
	}
	db, err := pgxpool.New(c, dsn)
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
	brokerOpts := []kgo.Opt{kgo.SeedBrokers(strings.Split(os.Getenv("BROKER"), ",")...)}
	if profile == "aws" {
		user, password := os.Getenv("KAFKA_USERNAME"), os.Getenv("KAFKA_PASSWORD")
		if user == "" || password == "" || os.Getenv("BROKER") == "" {
			panic("missing MSK credentials or bootstrap hosts")
		}
		brokerOpts = append(brokerOpts, kgo.DialTLSConfig(&tls.Config{MinVersion: tls.VersionTLS12}), kgo.SASL(scram.Auth{User: user, Pass: password}.AsSha512Mechanism()))
	} else {
		brokerOpts = append(brokerOpts, kgo.AllowAutoTopicCreation())
	}
	stopped := make(chan struct{})
	switch mode {
	case "api":
		a.Routes(r)
		mux := http.NewServeMux()
		observer, err := kgo.NewClient(brokerOpts...)
		check(err)
		defer observer.Close()
		mux.HandleFunc("GET /metrics", a.MetricsWithLag(observer))
		metrics = &http.Server{Addr: ":9090", Handler: mux, ReadHeaderTimeout: 5 * time.Second}
		go serve(metrics)
	case "publisher", "worker":
		if os.Getenv("BROKER") == "" {
			panic("missing broker")
		}
		opts := append(brokerOpts, kgo.RequiredAcks(kgo.AllISRAcks()), kgo.RecordDeliveryTimeout(12*time.Second))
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
