/*
Package social verifies sign-in identities from Google, Microsoft and GitHub.

Copyright (c) 2018 - 2026 PhotoPrism UG. All rights reserved.

	This program is free software: you can redistribute it and/or modify
	it under Version 3 of the GNU Affero General Public License (the "AGPL"):
	<https://docs.photoprism.app/license/agpl>

	This program is distributed in the hope that it will be useful,
	but WITHOUT ANY WARRANTY; without even the implied warranty of
	MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
	GNU Affero General Public License for more details.

	The AGPL is supplemented by our Trademark and Brand Guidelines,
	which describe how our Brand Assets may be used:
	<https://www.photoprism.app/trademark/>

Feel free to send an email to hello@photoprism.app if you have questions,
want to support our work, or just want to say hello.

Additional information can be found in our Developer Guide:
<https://docs.photoprism.app/developer-guide/>
*/
package social

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/zitadel/oidc/v3/pkg/client/rp"
	oidchttp "github.com/zitadel/oidc/v3/pkg/http"
	"github.com/zitadel/oidc/v3/pkg/oidc"
	"golang.org/x/oauth2"
)

// Config holds private server-side credentials and the registered callback URL.
// Microsoft requires an explicit tenant ID. Multi-tenant endpoints are unsupported.
type Config struct {
	ID           string
	ClientID     string
	ClientSecret string
	Tenant       string
	RedirectURL  string
}

// Identity contains only the stable account identifiers, never tokens or profile data.
type Identity struct {
	Provider string
	Issuer   string
	Subject  string
}

// idClaims discards profile data even when the issuer includes it.
type idClaims struct {
	oidc.TokenClaims
	Tenant          string `json:"tid"`
	AccessTokenHash string `json:"at_hash"`
}

// GetSubject treats a JSON null payload as a missing subject during verification.
func (c *idClaims) GetSubject() string {
	if c == nil {
		return ""
	}
	return c.Subject
}

// GetAccessTokenHash supplies the optional at_hash claim for token binding.
func (c *idClaims) GetAccessTokenHash() string {
	return c.AccessTokenHash
}

// Client is bound to a single provider and can be shared across sign-in attempts.
type Client struct {
	provider string
	issuer   string
	tenant   string
	oauth    oauth2.Config
	http     *http.Client
	keys     oidc.KeySet
}

var (
	tenantID     = regexp.MustCompile("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
	pkceVerifier = regexp.MustCompile("^[A-Za-z0-9._~-]{43,128}$")
	flowState    = regexp.MustCompile("^[A-Za-z0-9_-]{43}$")
	subjectID    = regexp.MustCompile("^[!-~]{1,255}$")

	// Upstream errors can include credentials, nonces and entire response bodies.
	errExchange = errors.New("social sign-in failed to exchange authorization code")
	errIdentity = errors.New("social sign-in failed to verify identity")
)

// New pins the provider endpoints, including signing keys, before any network access.
func New(cfg Config) (*Client, error) {
	if strings.TrimSpace(cfg.ClientID) == "" || strings.TrimSpace(cfg.ClientSecret) == "" {
		return nil, errors.New("social sign-in requires a client ID and secret")
	}
	if !validRedirect(cfg.RedirectURL) {
		return nil, errors.New("social sign-in requires an HTTPS or local callback URL")
	}

	c := &Client{
		provider: cfg.ID,
		oauth: oauth2.Config{
			ClientID:     cfg.ClientID,
			ClientSecret: cfg.ClientSecret,
			RedirectURL:  cfg.RedirectURL,
			Endpoint:     oauth2.Endpoint{AuthStyle: oauth2.AuthStyleInParams},
		},
		http: &http.Client{
			Timeout:       10 * time.Second,
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
	}

	var jwks string
	switch cfg.ID {
	case "github":
		c.issuer = "https://github.com"
		c.oauth.Endpoint.AuthURL = c.issuer + "/login/oauth/authorize"
		c.oauth.Endpoint.TokenURL = c.issuer + "/login/oauth/access_token"
		return c, nil
	case "google":
		c.issuer = "https://accounts.google.com"
		c.oauth.Endpoint.AuthURL = c.issuer + "/o/oauth2/v2/auth"
		c.oauth.Endpoint.TokenURL = "https://oauth2.googleapis.com/token"
		// Google requires openid plus either profile or email.
		c.oauth.Scopes = []string{"openid", "profile"}
		jwks = "https://www.googleapis.com/oauth2/v3/certs"
	case "microsoft":
		c.tenant = strings.ToLower(cfg.Tenant)
		if !tenantID.MatchString(c.tenant) || c.tenant == "00000000-0000-0000-0000-000000000000" {
			return nil, errors.New("Microsoft sign-in requires a tenant GUID")
		}
		base := "https://login.microsoftonline.com/" + c.tenant
		c.issuer = base + "/v2.0"
		c.oauth.Endpoint.AuthURL = base + "/oauth2/v2.0/authorize"
		c.oauth.Endpoint.TokenURL = base + "/oauth2/v2.0/token"
		c.oauth.Scopes = []string{"openid"}
		jwks = base + "/discovery/v2.0/keys"
	default:
		return nil, errors.New("unsupported social sign-in provider")
	}

	c.keys = rp.NewRemoteKeySet(c.http, jwks, rp.CacheTTL(time.Hour))
	return c, nil
}

// validRedirect allows plain HTTP only for local development.
func validRedirect(raw string) bool {
	u, err := url.Parse(raw)
	if err != nil || u.Hostname() == "" || u.User != nil || strings.ContainsAny(raw, "?#") {
		return false
	}
	local := u.Hostname() == "localhost" || u.Hostname() == "127.0.0.1" || u.Hostname() == "::1"
	return u.Scheme == "https" || (u.Scheme == "http" && local)
}

// AuthURL binds the authorization code to a caller-generated PKCE verifier.
// The caller must generate fresh state and nonce and validate state before Exchange.
func (c *Client) AuthURL(state, nonce, verifier string) string {
	// The browser challenge store issues a fresh 32-byte, raw URL-safe state.
	if !flowState.MatchString(state) || !pkceVerifier.MatchString(verifier) || state == verifier || state == nonce {
		return ""
	}
	opts := []oauth2.AuthCodeOption{oauth2.S256ChallengeOption(verifier)}
	if c.provider != "github" {
		if nonce == "" {
			return ""
		}
		opts = append(opts, oauth2.SetAuthURLParam("nonce", nonce))
	}
	return c.oauth.AuthCodeURL(state, opts...)
}

// Exchange redeems a single code and verifies the account before discarding the tokens.
func (c *Client) Exchange(ctx context.Context, code, nonce, verifier string) (Identity, error) {
	if code == "" || !pkceVerifier.MatchString(verifier) || (c.provider != "github" && nonce == "") {
		return Identity{}, errExchange
	}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	ctx = context.WithValue(ctx, oauth2.HTTPClient, c.http)
	token, err := c.oauth.Exchange(ctx, code, oauth2.VerifierOption(verifier))
	if err != nil || !token.Valid() || !strings.EqualFold(token.TokenType, "bearer") {
		return Identity{}, errExchange
	}

	if c.provider == "github" {
		return c.githubIdentity(ctx, token)
	}
	return c.oidcIdentity(ctx, token, nonce)
}

// oidcIdentity verifies the signature, issuer, audience, authorized party, times,
// nonce and optional access token hash before trusting the signed subject.
func (c *Client) oidcIdentity(ctx context.Context, token *oauth2.Token, nonce string) (Identity, error) {
	raw, ok := token.Extra("id_token").(string)
	if !ok || raw == "" {
		return Identity{}, errIdentity
	}

	verifier := rp.NewIDTokenVerifier(c.issuer, c.oauth.ClientID, c.keys,
		rp.WithSupportedSigningAlgorithms("RS256"),
		rp.WithNonce(func(context.Context) string { return nonce }),
		rp.WithISSVerifier(func(issuer string) error {
			// Google documents a second legacy issuer. Always return the canonical form.
			if issuer == c.issuer || (c.provider == "google" && issuer == "accounts.google.com") {
				return nil
			}
			return errIdentity
		}),
	)
	claims, err := rp.VerifyTokens[*idClaims](ctx, token.AccessToken, raw, verifier)
	if err != nil || len(claims.Audience) != 1 || claims.NotBefore.AsTime().After(time.Now()) || !subjectID.MatchString(claims.Subject) {
		return Identity{}, errIdentity
	}
	if c.provider == "microsoft" && claims.Tenant != c.tenant {
		return Identity{}, errIdentity
	}

	return Identity{Provider: c.provider, Issuer: c.issuer, Subject: claims.Subject}, nil
}

// githubIdentity retrieves the numeric account ID directly from GitHub.
// Account names and profile email addresses can change.
func (c *Client) githubIdentity(ctx context.Context, token *oauth2.Token) (Identity, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://api.github.com/user", nil)
	if err != nil {
		return Identity{}, errIdentity
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "BrandPrism")
	token.SetAuthHeader(req)

	var user struct {
		ID int64 `json:"id"`
	}
	if err := oidchttp.HttpRequest(c.http, req, &user); err != nil || user.ID <= 0 {
		return Identity{}, errIdentity
	}
	return Identity{Provider: c.provider, Issuer: c.issuer, Subject: strconv.FormatInt(user.ID, 10)}, nil
}
