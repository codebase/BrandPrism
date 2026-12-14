package api

import (
	"archive/zip"
	"context"
	"errors"
	"io"
	"time"

	"github.com/creatorKoo/zipcrypt"

	"github.com/photoprism/photoprism/internal/config"
)

// writeEncryptedLibraryBackup leaves only a generic filename visible. Stream the
// inner ZIP straight into the AES entry so plaintext is never staged on disk.
func writeEncryptedLibraryBackup(ctx context.Context, c *config.Config, w io.Writer, request libraryBackupRequest) (err error) {
	if err = ctx.Err(); err != nil {
		return err
	}
	outer := zipcrypt.NewWriter(w)
	defer func() { err = errors.Join(err, outer.Close()) }()
	entry, err := outer.CreateWith(&zip.FileHeader{
		Name: "BrandPrism-library.zip", Method: zip.Store, Modified: time.Now().UTC(),
	}, zipcrypt.Options{Method: zipcrypt.AES256, Password: request.Password})
	if err != nil {
		return err
	}
	return writeLibraryBackup(ctx, c, entry, request.IncludeBrandRecords)
}
