package iap

import "crypto/elliptic"

// ecdsaCurve is the only curve IAP signs with.
func ecdsaCurve() elliptic.Curve { return elliptic.P256() }
