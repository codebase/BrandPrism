package assetstore

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"io"
	"os"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/aws/aws-sdk-go-v2/service/s3/types"
)

const partSize int64 = 16 << 20

// Put writes an immutable, private object from a bounded staging file.
// Never remove an object on an uncertain write or conditional-write failure.
func (s *Store) Put(ctx context.Context, key string, f *os.File, size int64, sha256hex string) error {
	if !s.validKey(key) || s.Backend != "s3" || f == nil || size <= 0 || size > 10000*partSize || !digestHex.MatchString(sha256hex) {
		return errInvalid
	}
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() || info.Size() != size {
		return errInvalid
	}
	full := s.prefix + key
	metadata := map[string]string{"sha256": sha256hex}
	var etag string
	if size <= partSize {
		digest, _ := hex.DecodeString(sha256hex)
		result, e := s.client.PutObject(ctx, &s3.PutObjectInput{
			Bucket: &s.bucket, Key: &full, Metadata: metadata,
			Body: io.NewSectionReader(f, 0, size), ContentLength: &size,
			ContentType: aws.String("application/octet-stream"), IfNoneMatch: aws.String("*"),
			ChecksumSHA256: aws.String(base64.StdEncoding.EncodeToString(digest)),
		})
		if e != nil {
			return failure(ctx)
		}
		etag = aws.ToString(result.ETag)
	} else {
		etag, err = s.multipart(ctx, full, f, size, metadata)
		if err != nil {
			return err
		}
	}
	// Validate metadata against the stored object before allowing SQL publication.
	stored, err := s.head(ctx, full, size, sha256hex)
	if err != nil {
		return err
	}
	if etag != "" && etag != stored {
		return errInvalid
	}
	return nil
}

// multipart streams independent sections. It computes a checksum per part,
// verifies the whole-file hash, then conditionally publishes the completed object.
func (s *Store) multipart(ctx context.Context, key string, f *os.File, size int64, metadata map[string]string) (string, error) {
	created, err := s.client.CreateMultipartUpload(ctx, &s3.CreateMultipartUploadInput{
		Bucket: &s.bucket, Key: &key, Metadata: metadata, ContentType: aws.String("application/octet-stream"),
		ChecksumAlgorithm: types.ChecksumAlgorithmSha256,
	})
	if err != nil || aws.ToString(created.UploadId) == "" {
		return "", failure(ctx)
	}
	complete := false
	defer func() {
		if complete {
			return
		}
		// The original request may have disconnected. Give cleanup its own short deadline.
		cleanup, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		_, _ = s.client.AbortMultipartUpload(cleanup, &s3.AbortMultipartUploadInput{
			Bucket: &s.bucket, Key: &key, UploadId: created.UploadId,
		})
	}()
	total := sha256.New()
	var parts []types.CompletedPart
	buf := make([]byte, 128<<10)
	for pos := int64(0); pos < size; pos += partSize {
		if err = ctx.Err(); err != nil {
			return "", err
		}
		n := min(size-pos, partSize)
		h := sha256.New()
		if count, e := io.CopyBuffer(io.MultiWriter(h, total), io.NewSectionReader(f, pos, n), buf); e != nil || count != n {
			return "", errInvalid
		}
		checksum := base64.StdEncoding.EncodeToString(h.Sum(nil))
		index := int32(len(parts) + 1)
		res, e := s.client.UploadPart(ctx, &s3.UploadPartInput{
			Bucket: &s.bucket, Key: &key, UploadId: created.UploadId, PartNumber: &index,
			ChecksumSHA256: &checksum, ContentLength: &n, Body: io.NewSectionReader(f, pos, n),
		})
		if e != nil {
			return "", failure(ctx)
		}
		if aws.ToString(res.ETag) == "" || (res.ChecksumSHA256 != nil && *res.ChecksumSHA256 != checksum) {
			return "", errInvalid
		}
		parts = append(parts, types.CompletedPart{PartNumber: &index, ETag: res.ETag, ChecksumSHA256: &checksum})
	}
	if hex.EncodeToString(total.Sum(nil)) != metadata["sha256"] {
		return "", errInvalid
	}
	result, err := s.client.CompleteMultipartUpload(ctx, &s3.CompleteMultipartUploadInput{
		Bucket: &s.bucket, Key: &key, UploadId: created.UploadId, IfNoneMatch: aws.String("*"),
		MultipartUpload: &types.CompletedMultipartUpload{Parts: parts},
	})
	if err != nil {
		return "", failure(ctx)
	}
	complete = true
	return aws.ToString(result.ETag), nil
}

// Delete removes a single unreferenced blob. Existing bucket revision and
// retention policies still apply. No bucket-wide operations are needed.
func (s *Store) Delete(ctx context.Context, key string) error {
	if !s.validKey(key) {
		return errInvalid
	}
	_, err := s.client.DeleteObject(ctx, &s3.DeleteObjectInput{Bucket: &s.bucket, Key: aws.String(s.prefix + key)})
	if err != nil {
		return failure(ctx)
	}
	return nil
}
