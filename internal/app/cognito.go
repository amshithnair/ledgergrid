package app

import (
	"context"
	"github.com/coreos/go-oidc/v3/oidc"
	"github.com/gin-gonic/gin"
	"os"
	"strings"
	"time"
)

type accessClaims struct {
	Client string   `json:"client_id"`
	Use    string   `json:"token_use"`
	Groups []string `json:"cognito:groups"`
}

func (a accessClaims) role(client string) string {
	if client == "" || a.Client != client || a.Use != "access" {
		return ""
	}
	var role string
	for _, group := range a.Groups {
		switch group {
		case "WRITER", "OPERATOR", "VIEWER":
			if role != "" {
				return ""
			}
			role = group
		}
	}
	return role
}

func cognitoAuth() gin.HandlerFunc {
	issuer, client := os.Getenv("COGNITO_ISSUER"), os.Getenv("COGNITO_CLIENT_ID")
	if !strings.HasPrefix(issuer, "https://") || client == "" {
		panic("missing Cognito configuration")
	}
	keys := oidc.NewRemoteKeySet(context.Background(), issuer+"/.well-known/jwks.json")
	// Cognito access tokens bind the app through client_id. ID tokens use aud.
	verifier := oidc.NewVerifier(issuer, keys, &oidc.Config{SkipClientIDCheck: true, SupportedSigningAlgs: []string{"RS256"}})
	return func(g *gin.Context) {
		raw, ok := strings.CutPrefix(g.GetHeader("Authorization"), "Bearer ")
		if !ok || raw == "" || len(raw) > 16384 {
			fail(g, 401, "AUTH_REQUIRED")
			return
		}
		ctx, cancel := context.WithTimeout(g.Request.Context(), 4*time.Second)
		defer cancel()
		token, err := verifier.Verify(ctx, raw)
		var claims accessClaims
		if err != nil || token.Subject == "" || token.Claims(&claims) != nil || claims.Use != "access" || claims.Client != client {
			fail(g, 401, "AUTH_REQUIRED")
			return
		}
		role := claims.role(client)
		if role == "" {
			fail(g, 403, "FORBIDDEN")
			return
		}
		g.Set("role", role)
		g.Set("actor", "cognito:"+token.Subject)
	}
}
