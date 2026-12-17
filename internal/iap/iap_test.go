package iap

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"
)

const aud = "/projects/123/global/backendServices/456"

var now = time.Unix(1_800_000_000, 0)

func newKey(t *testing.T) *ecdsa.PrivateKey {
	t.Helper()
	k, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	return k
}

// sign builds an IAP-shaped ES256 token.
func sign(t *testing.T, k *ecdsa.PrivateKey, alg, kid string, c claims) string {
	t.Helper()
	enc := func(v any) string { b, _ := json.Marshal(v); return base64.RawURLEncoding.EncodeToString(b) }
	head := enc(map[string]string{"alg": alg, "kid": kid, "typ": "JWT"})
	body := enc(c)
	digest := sha256.Sum256([]byte(head + "." + body))
	r, s, err := ecdsa.Sign(rand.Reader, k, digest[:])
	if err != nil {
		t.Fatal(err)
	}
	sig := make([]byte, 64)
	r.FillBytes(sig[:32])
	s.FillBytes(sig[32:])
	return head + "." + body + "." + base64.RawURLEncoding.EncodeToString(sig)
}

func good() claims {
	return claims{Iss: Issuer, Aud: aud, Exp: now.Unix() + 300, Iat: now.Unix() - 5,
		Email: "accounts.google.com:priya@equitylist.co"}
}

func TestVerify(t *testing.T) {
	k, other := newKey(t), newKey(t)
	v := &Verifier{Audience: aud, Keys: StaticKeys{"k1": &k.PublicKey}, Now: func() time.Time { return now }}
	ctx := context.Background()

	email, err := v.Verify(ctx, sign(t, k, "ES256", "k1", good()))
	if err != nil || email != "priya@equitylist.co" {
		t.Fatalf("valid token: %q, %v", email, err)
	}

	bad := map[string]string{
		"wrong audience":  sign(t, k, "ES256", "k1", func() claims { c := good(); c.Aud = "/other"; return c }()),
		"expired":         sign(t, k, "ES256", "k1", func() claims { c := good(); c.Exp = now.Unix() - 1; return c }()),
		"wrong issuer":    sign(t, k, "ES256", "k1", func() claims { c := good(); c.Iss = "https://evil"; return c }()),
		"no email":        sign(t, k, "ES256", "k1", func() claims { c := good(); c.Email = ""; return c }()),
		"signed by other": sign(t, other, "ES256", "k1", good()),
		"unknown kid":     sign(t, k, "ES256", "k9", good()),
		"alg none":        sign(t, k, "none", "k1", good()),
		"garbage":         "a.b.c",
	}
	for name, token := range bad {
		if email, err := v.Verify(ctx, token); err == nil {
			t.Errorf("%s: accepted as %q", name, email)
		}
	}
}

func TestParseJWKS(t *testing.T) {
	k := newKey(t)
	raw, err := k.PublicKey.Bytes() // 0x04 || x || y
	if err != nil {
		t.Fatal(err)
	}
	b64 := base64.RawURLEncoding.EncodeToString
	doc := fmt.Sprintf(`{"keys":[{"kid":"k1","kty":"EC","crv":"P-256","x":%q,"y":%q},{"kid":"rsa","kty":"RSA"}]}`,
		b64(raw[1:33]), b64(raw[33:]))
	keys, err := ParseJWKS(bytes.NewReader([]byte(doc)))
	if err != nil || len(keys) != 1 || !keys["k1"].Equal(&k.PublicKey) {
		t.Fatalf("keys = %v, err = %v", keys, err)
	}
	if _, err := ParseJWKS(strings.NewReader(`{"keys":[]}`)); err == nil {
		t.Error("an empty key set was accepted")
	}
}
