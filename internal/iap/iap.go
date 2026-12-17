// Package iap verifies the identity Google Identity-Aware Proxy attaches to
// each request it lets through to the inbox.
//
// IAP is the gate; this is the check that the request actually came through
// it. Without it, anyone who reaches the backend directly — a misrouted path,
// a firewall change — could send x-goog-authenticated-user-email themselves.
// The signed JWT in x-goog-iap-jwt-assertion is the part they cannot forge.
package iap

import (
	"context"
	"crypto/ecdsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"net/http"
	"strings"
	"time"
)

// Header carries the signed assertion.
const Header = "X-Goog-Iap-Jwt-Assertion"

// Issuer is what IAP puts in iss.
const Issuer = "https://cloud.google.com/iap"

// KeySource resolves a key id to Google's public key.
type KeySource interface {
	Key(ctx context.Context, kid string) (*ecdsa.PublicKey, error)
}

// Verifier checks assertions for one backend service.
type Verifier struct {
	// Audience is /projects/<number>/global/backendServices/<id>.
	Audience string
	Keys     KeySource
	Now      func() time.Time
}

// ErrNoAssertion means the request did not come through IAP at all.
var ErrNoAssertion = errors.New("no IAP assertion: open the inbox through IAP")

type claims struct {
	Iss   string `json:"iss"`
	Aud   string `json:"aud"`
	Exp   int64  `json:"exp"`
	Iat   int64  `json:"iat"`
	Email string `json:"email"`
}

// Identity returns the verified email for a request.
func (v *Verifier) Identity(r *http.Request) (string, error) {
	token := r.Header.Get(Header)
	if token == "" {
		return "", ErrNoAssertion
	}
	return v.Verify(r.Context(), token)
}

// Verify checks signature, issuer, audience and time, and returns the email.
func (v *Verifier) Verify(ctx context.Context, token string) (string, error) {
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		return "", errors.New("malformed assertion")
	}
	var head struct {
		Alg string `json:"alg"`
		Kid string `json:"kid"`
	}
	var c claims
	if err := decodePart(parts[0], &head); err != nil {
		return "", err
	}
	if err := decodePart(parts[1], &c); err != nil {
		return "", err
	}
	if head.Alg != "ES256" {
		// Never let the token pick a weaker algorithm, or "none".
		return "", fmt.Errorf("unexpected algorithm %q", head.Alg)
	}
	key, err := v.Keys.Key(ctx, head.Kid)
	if err != nil {
		return "", err
	}
	sig, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil || len(sig) != 64 {
		return "", errors.New("malformed signature")
	}
	digest := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
	r, s := new(big.Int).SetBytes(sig[:32]), new(big.Int).SetBytes(sig[32:])
	if !ecdsa.Verify(key, digest[:], r, s) {
		return "", errors.New("bad signature")
	}
	return v.checkClaims(c)
}

func (v *Verifier) checkClaims(c claims) (string, error) {
	now := time.Now
	if v.Now != nil {
		now = v.Now
	}
	t := now().Unix()
	switch {
	case c.Iss != Issuer:
		return "", fmt.Errorf("unexpected issuer %q", c.Iss)
	case v.Audience == "" || c.Aud != v.Audience:
		return "", errors.New("assertion is for a different backend")
	case c.Exp < t:
		return "", errors.New("assertion expired")
	case c.Iat > t+60:
		return "", errors.New("assertion issued in the future")
	case c.Email == "":
		return "", errors.New("assertion names no one")
	}
	// IAP prefixes the email with its identity source ("accounts.google.com:").
	if _, email, found := strings.Cut(c.Email, ":"); found {
		return email, nil
	}
	return c.Email, nil
}

func decodePart(part string, into any) error {
	raw, err := base64.RawURLEncoding.DecodeString(part)
	if err != nil {
		return errors.New("malformed assertion")
	}
	if err := json.Unmarshal(raw, into); err != nil {
		return errors.New("malformed assertion")
	}
	return nil
}
