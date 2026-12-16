//go:build brandprism_s3check

// Run only via scripts/test/brandprism-s3.mjs in an isolated provider container.
package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/stretchr/testify/require"

	"github.com/photoprism/photoprism/internal/assetstore"
)

// fixtureStore uses only container-local credentials and a fixed loopback origin.
// Provision one private bucket through an independent SDK client for the test.
func fixtureStore(t *testing.T) (*assetstore.Store, *s3.Client) {
	t.Helper()
	var port, access, secret string
	switch os.Getenv("BP_S3_FIXTURE") {
	case "rustfs":
		port, access, secret = "9000", os.Getenv("RUSTFS_ACCESS_KEY"), os.Getenv("RUSTFS_SECRET_KEY")
	case "seaweedfs":
		port, access, secret = "8333", os.Getenv("AWS_ACCESS_KEY_ID"), os.Getenv("AWS_SECRET_ACCESS_KEY")
	default:
		t.Fatal("use the isolated provider test runner")
	}
	if len(access) != 20 || len(secret) != 40 {
		t.Fatal("missing temporary credentials")
	}
	endpoint := "http://127.0.0.1:" + port
	dir := t.TempDir()
	for key, value := range map[string]string{"ACCESS_KEY_ID": access, "SECRET_ACCESS_KEY": secret} {
		path := filepath.Join(dir, key)
		require.NoError(t, os.WriteFile(path, []byte(value), 0600))
		t.Setenv("BRANDPRISM_S3_"+key+"_FILE", path)
	}
	t.Setenv("BRANDPRISM_ASSET_STORAGE", "s3")
	t.Setenv("BRANDPRISM_S3_REGION", "us-east-1")
	t.Setenv("BRANDPRISM_S3_BUCKET", testBucket)
	t.Setenv("BRANDPRISM_S3_PREFIX", "team/library")
	t.Setenv("BRANDPRISM_S3_ENDPOINT", endpoint)
	t.Setenv("BRANDPRISM_S3_PATH_STYLE", "true")
	t.Setenv("BRANDPRISM_S3_SESSION_TOKEN_FILE", "")
	store, err := assetstore.Current()
	require.NoError(t, err)
	client := s3.New(s3.Options{
		Region: "us-east-1", BaseEndpoint: aws.String(endpoint), UsePathStyle: true,
		Credentials: aws.CredentialsProviderFunc(func(context.Context) (aws.Credentials, error) {
			return aws.Credentials{AccessKeyID: access, SecretAccessKey: secret}, nil
		}),
		HTTPClient: &http.Client{Timeout: 4 * time.Second, Transport: &http.Transport{},
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }},
		RetryMaxAttempts: 1,
	})
	var code string
	ready := func() bool {
		_, err := client.CreateBucket(t.Context(), &s3.CreateBucketInput{Bucket: aws.String(testBucket)})
		if err == nil {
			return true
		}
		var apiErr interface{ ErrorCode() string }
		if errors.As(err, &apiErr) {
			code = apiErr.ErrorCode()
			return code == "BucketAlreadyOwnedByYou"
		}
		return false
	}
	deadline := time.Now().Add(45 * time.Second)
	for !ready() {
		if time.Now().After(deadline) {
			t.Fatalf("provider did not accept CreateBucket (%s)", code)
		}
		time.Sleep(300 * time.Millisecond)
	}
	return store, client
}

const testBucket = "brandprism-test"

// TestS3Provider exercises the real storage driver, including conditional completion
// of multipart uploads and a range spanning the 16 MiB part boundary.
func TestS3Provider(t *testing.T) {
	store, admin := fixtureStore(t)
	ctx := t.Context()
	for _, tc := range []struct {
		name string
		size int
	}{{"single", 4096}, {"multipart", 17 << 20}} {
		t.Run(tc.name, func(t *testing.T) {
			key := "campaign/" + tc.name
			name := filepath.Join(t.TempDir(), "upload")
			body := make([]byte, tc.size)
			for i := range body {
				body[i] = byte(i % 251)
			}
			// Distinct content makes an accidentally overwritten original detectable.
			put := func(data []byte) (string, error) {
				t.Helper()
				sum := sha256.Sum256(data)
				digest := hex.EncodeToString(sum[:])
				require.NoError(t, os.WriteFile(name, data, 0600))
				file, err := os.Open(name)
				require.NoError(t, err)
				defer file.Close()
				return digest, store.Put(ctx, key, file, int64(len(data)), digest)
			}
			digest, err := put(body)
			require.NoError(t, err, "upload and metadata verification")
			other, err := put(bytes.Repeat([]byte{19}, tc.size))
			require.Error(t, err, "provider accepted a duplicate object key")
			size := int64(tc.size)
			_, err = store.Open(ctx, key, size, other)
			require.Error(t, err, "wrong digest accepted")
			// Existing S3 revisions stay bound to the store when new writes switch to disk.
			t.Setenv("BRANDPRISM_ASSET_STORAGE", "local")
			local, err := assetstore.Current()
			require.NoError(t, err)
			require.Equal(t, "local", local.Backend)
			require.Equal(t, store.Binding(), local.Binding())
			src, err := local.Open(ctx, key, size, digest)
			require.NoError(t, err)
			offset := min(tc.size/2, (16<<20)-4)
			buf := make([]byte, 32)
			_, err = src.ReadAt(buf, int64(offset))
			require.NoError(t, err)
			require.True(t, bytes.Equal(buf, body[offset:offset+len(buf)]), "incorrect range")
			h := sha256.New()
			n, err := io.Copy(h, src)
			require.NoError(t, err)
			require.Equal(t, size, n)
			require.Equal(t, digest, hex.EncodeToString(h.Sum(nil)))
			require.NoError(t, src.Close())

			require.NoError(t, local.Delete(ctx, key))
			_, err = store.Open(ctx, key, size, digest)
			require.Error(t, err, "deleted object is still readable")
		})
	}
	current, err := admin.ListObjectsV2(ctx, &s3.ListObjectsV2Input{Bucket: aws.String(testBucket)})
	require.NoError(t, err)
	require.Empty(t, current.Contents)
	pending, err := admin.ListMultipartUploads(ctx, &s3.ListMultipartUploadsInput{Bucket: aws.String(testBucket)})
	require.NoError(t, err)
	require.Empty(t, pending.Uploads, "abandoned multipart upload")
}
