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
	"regexp"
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
		r, err := http.Get("http://localhost:8080/health/ready")
		if err != nil || r.StatusCode != 200 {
			os.Exit(1)
		}
		return
	}
	c := context.Background()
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
	gin.SetMode(gin.ReleaseMode)
	r := gin.New()
	r.Use(gin.Recovery())
	var k *kgo.Client
	switch mode {
	case "api":
		a.Routes(r)
		mux := http.NewServeMux()
		mux.HandleFunc("GET /metrics", a.Metrics)
		go func() {
			check((&http.Server{Addr: ":9090", Handler: mux, ReadHeaderTimeout: 5 * time.Second}).ListenAndServe())
		}()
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
		go a.Run(c, k, mode == "worker")
	default:
		panic("unknown mode")
	}
	r.GET("/health/live", func(g *gin.Context) { g.Status(200) })
	r.GET("/health/ready", func(g *gin.Context) {
		ctx, cancel := context.WithTimeout(g.Request.Context(), 2*time.Second)
		defer cancel()
		if db.Ping(ctx) != nil || k != nil && k.Ping(ctx) != nil {
			g.Status(503)
			return
		}
		g.Status(200)
	})
	srv := http.Server{Addr: ":8080", Handler: r, ReadTimeout: 10 * time.Second, WriteTimeout: 30 * time.Second}
	check(srv.ListenAndServe())
}
