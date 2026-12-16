package assetstore

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"hash"
	"io"
	"math"
	"os"
	"strings"
	"sync"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/s3"
)

// Reader supports HTTP byte ranges, archive inspection and agent chunk delivery.
type Reader interface {
	io.ReadSeekCloser
	io.ReaderAt
}

// head checks the database's immutable file identity and pins all reads to this ETag.
func (s *Store) head(ctx context.Context, key string, size int64, digest string) (string, error) {
	head, err := s.client.HeadObject(ctx, &s3.HeadObjectInput{Bucket: &s.bucket, Key: &key})
	if err != nil {
		return "", failure(ctx)
	}
	tag := aws.ToString(head.ETag)
	if tag == "" || tag == "*" || strings.ContainsAny(tag, "\r\n, ") ||
		aws.ToInt64(head.ContentLength) != size || head.Metadata["sha256"] != digest {
		return "", errInvalid
	}
	return tag, nil
}

// Open confirms that a revision is available, without fetching the payload until needed.
func (s *Store) Open(ctx context.Context, key string, size int64, sha256hex string) (Reader, error) {
	if !s.validKey(key) || size <= 0 || !digestHex.MatchString(sha256hex) {
		return nil, errInvalid
	}
	full := s.prefix + key
	tag, err := s.head(ctx, full, size, sha256hex)
	if err != nil {
		return nil, err
	}
	child, cancel := context.WithCancel(ctx)
	return &object{ctx: child, cancel: cancel, store: s, key: full, size: size, tag: tag, digest: sha256hex, sum: sha256.New()}, nil
}

type object struct {
	ctx              context.Context
	cancel           context.CancelFunc
	store            *Store
	key, tag, digest string
	size             int64
	mu               sync.Mutex
	pos, end         int64
	sum              hash.Hash
	body             io.ReadCloser
	closed           bool
}

// section issues a bounded, version-pinned GET. Servers must honor ranges exactly.
func (o *object) section(start, n int64) (io.ReadCloser, error) {
	in := &s3.GetObjectInput{Bucket: &o.store.bucket, Key: &o.key, IfMatch: &o.tag}
	expectedRange := ""
	if start != 0 || n != o.size {
		in.Range = aws.String(fmt.Sprintf("bytes=%d-%d", start, start+n-1))
		expectedRange = fmt.Sprintf("bytes %d-%d/%d", start, start+n-1, o.size)
	}
	res, err := o.store.client.GetObject(o.ctx, in)
	if err != nil {
		return nil, failure(o.ctx)
	}
	if aws.ToString(res.ETag) != o.tag || res.Metadata["sha256"] != o.digest ||
		aws.ToInt64(res.ContentLength) != n || aws.ToString(res.ContentRange) != expectedRange {
		_ = res.Body.Close()
		return nil, errInvalid
	}
	return res.Body, nil
}

// ReadAt does not change the sequential stream, even when called concurrently.
func (o *object) ReadAt(p []byte, off int64) (int, error) {
	if off < 0 {
		return 0, os.ErrInvalid
	}
	if err := o.ctx.Err(); err != nil {
		return 0, err
	}
	done := 0
	for done < len(p) {
		if off >= o.size {
			return done, io.EOF
		}
		count := min(int64(len(p)-done), partSize, o.size-off)
		body, err := o.section(off, count)
		if err != nil {
			return done, err
		}
		n, err := io.ReadFull(body, p[done:done+int(count)])
		_ = body.Close()
		done += n
		if err != nil {
			return done, failure(o.ctx)
		}
		off += int64(n)
	}
	return done, nil
}

// release discards an unfinished range after a seek, close or stream error.
func (o *object) release() {
	if o.body != nil {
		_ = o.body.Close()
		o.body = nil
	}
}

// Read reuses a stream across small reads and verifies the SHA-256 when a
// sequential pass reaches the end. Partial reads are guarded by If-Match.
func (o *object) Read(p []byte) (int, error) {
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.closed {
		return 0, os.ErrClosed
	}
	if err := o.ctx.Err(); err != nil {
		return 0, err
	}
	if len(p) == 0 {
		return 0, nil
	}
	if o.pos >= o.size {
		return 0, io.EOF
	}
	if o.body == nil {
		count := min(partSize, o.size-o.pos)
		body, err := o.section(o.pos, count)
		if err != nil {
			return 0, err
		}
		o.body, o.end = body, o.pos+count
	}
	n, err := o.body.Read(p[:min(int64(len(p)), o.end-o.pos)])
	o.pos += int64(n)
	if o.sum != nil {
		_, _ = o.sum.Write(p[:n])
		if o.pos == o.size && hex.EncodeToString(o.sum.Sum(nil)) != o.digest {
			o.release()
			return 0, errInvalid
		}
	}
	if o.pos == o.end || err != nil {
		o.release()
	}
	if err != nil && !(err == io.EOF && o.pos == o.end) {
		return n, failure(o.ctx)
	}
	return n, nil
}

// Seek performs no network I/O. A rewind re-enables complete-file verification.
func (o *object) Seek(offset int64, whence int) (int64, error) {
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.closed {
		return 0, os.ErrClosed
	}
	var base int64
	switch whence {
	case io.SeekStart:
	case io.SeekCurrent:
		base = o.pos
	case io.SeekEnd:
		base = o.size
	default:
		return 0, os.ErrInvalid
	}
	if offset < -base || offset > math.MaxInt64-base {
		return 0, os.ErrInvalid
	}
	target := base + offset
	if target != o.pos {
		o.release()
		o.pos = target
		o.sum = nil
		if target == 0 {
			o.sum = sha256.New()
		}
	}
	return o.pos, nil
}

// Close cancels in-flight GETs and releases the sequential response.
func (o *object) Close() error {
	o.cancel()
	o.mu.Lock()
	defer o.mu.Unlock()
	o.closed = true
	o.release()
	return nil
}
