// Package migrations holds the schema, embedded so `tackserver migrate` is
// always consistent with the code that queries the result.
package migrations

import "embed"

// FS is every migration, applied in name order by goose.
//
//go:embed *.sql
var FS embed.FS
