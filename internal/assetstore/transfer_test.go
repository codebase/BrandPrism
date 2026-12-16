package assetstore

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

// checksum returns the database representation of a staged file's SHA-256.
func checksum(data []byte) string {
	digest := sha256.Sum256(data)
	return hex.EncodeToString(digest[:])
}

// stage deliberately leaves the file offset at EOF as the uploader does.
func stage(t *testing.T, data []byte) *os.File {
	t.Helper()
	f, err := os.CreateTemp(t.TempDir(), "stage")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = f.Close() })
	if _, err = f.Write(data); err != nil {
		t.Fatal(err)
	}
	return f
}

// TestS3Transfer exercises real SDK signing, create-only PUT, streaming and range reads.
func TestS3Transfer(t *testing.T) {
	payload := []byte("a complete library file")
	digest := checksum(payload)
	sum := sha256.Sum256(payload)
	var mu sync.Mutex
	var exists bool
	const key = "asset/revision"
	s := testStore(t, func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		if r.URL.Path != "/qa-assets/brandprism/"+key || r.Header.Get("X-Amz-Acl") != "" || r.Header.Get("Authorization") == "" {
			t.Error("unexpected object request")
		}
		switch r.Method {
		case "PUT":
			if r.Header.Get("If-None-Match") != "*" || r.Header.Get("X-Amz-Meta-Sha256") != digest || r.Header.Get("X-Amz-Checksum-Sha256") != base64.StdEncoding.EncodeToString(sum[:]) || r.ContentLength != int64(len(payload)) {
				t.Error("missing upload precondition or checksum")
			}
			b, err := io.ReadAll(r.Body)
			if err != nil || !bytes.Equal(payload, b) {
				t.Error("invalid PUT data")
			}
			if exists {
				w.WriteHeader(412)
				return
			}
			exists = true
			w.Header().Set("ETag", `"object"`)
			w.WriteHeader(200)
		case "HEAD", "GET":
			if !exists {
				w.WriteHeader(404)
				return
			}
			if r.Method == "GET" && r.Header.Get("If-Match") != `"object"` {
				t.Error("unconditional data request")
			}
			w.Header().Set("ETag", `"object"`)
			w.Header().Set("X-Amz-Meta-Sha256", digest)
			http.ServeContent(w, r, "file.bin", time.Time{}, bytes.NewReader(payload))
		case "DELETE":
			exists = false
			w.WriteHeader(204)
		default:
			t.Error("unexpected method")
		}
	})
	ctx := t.Context()
	f := stage(t, payload)
	size := int64(len(payload))
	if err := s.Put(ctx, key, f, size-1, digest); err != errInvalid {
		t.Fatal("partial source accepted")
	}
	if err := s.Put(ctx, key, f, size, digest); err != nil {
		t.Fatal(err)
	}
	if err := s.Put(ctx, key, f, size, digest); err != errUnavailable {
		t.Fatal("immutable key overwritten")
	}
	if _, err := s.Open(ctx, key, size+1, digest); err != errInvalid {
		t.Fatal("size mismatch accepted")
	}
	if _, err := s.Open(ctx, key, size, checksum(nil)); err != errInvalid {
		t.Fatal("hash mismatch accepted")
	}
	r, err := s.Open(ctx, key, size, digest)
	if err != nil {
		t.Fatal(err)
	}
	defer r.Close()
	first := make([]byte, 3)
	if _, err = io.ReadFull(r, first); err != nil || string(first) != "a c" {
		t.Fatal("opening read failed", err)
	}
	var wg sync.WaitGroup
	for offset := 0; offset < 5; offset++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			sample := make([]byte, 4)
			if n, e := r.ReadAt(sample, int64(offset)); e != nil || n != 4 || !bytes.Equal(sample, payload[offset:offset+4]) {
				t.Error("invalid ReadAt", e)
			}
		}()
	}
	wg.Wait()
	if pos, e := r.Seek(0, io.SeekCurrent); e != nil || pos != 3 {
		t.Fatal("ReadAt changed sequential position")
	}
	if pos, e := r.Seek(-4, io.SeekEnd); e != nil || pos != size-4 {
		t.Fatal(e)
	}
	last, e := io.ReadAll(r)
	if e != nil || string(last) != "file" {
		t.Fatal("range read failed", e)
	}
	if n, readErr := r.ReadAt(first, size-1); n != 1 || readErr != io.EOF {
		t.Fatal("partial tail not signaled")
	}
	if _, e = r.Seek(-1, io.SeekStart); e == nil {
		t.Fatal("negative offset accepted")
	}
	if _, e = r.Seek(0, io.SeekStart); e != nil {
		t.Fatal(e)
	}
	data, e := io.ReadAll(r)
	if e != nil || !bytes.Equal(data, payload) {
		t.Fatal("full read failed", e)
	}
	if err = r.Close(); err != nil {
		t.Fatal(err)
	}
	if _, e = r.Read(first); !errors.Is(e, os.ErrClosed) {
		t.Fatal("read succeeded after close")
	}
	if err = s.Delete(ctx, key); err != nil {
		t.Fatal(err)
	}
	if _, err = s.Open(ctx, key, size, digest); err != errUnavailable {
		t.Fatal("missing object accepted")
	}
}

// TestChangedObject confirms a stale, malformed or wrong ranged response is never delivered.
func TestChangedObject(t *testing.T) {
	data := []byte("01234567")
	digest := checksum(data)
	for _, scenario := range []string{"changed", "wrong-range", "wrong-metadata", "wrong-body", "truncated"} {
		t.Run(scenario, func(t *testing.T) {
			s := testStore(t, func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("ETag", `"original"`)
				w.Header().Set("X-Amz-Meta-Sha256", digest)
				w.Header().Set("Content-Length", "8")
				if r.Method == "HEAD" {
					w.WriteHeader(200)
					return
				}
				switch scenario {
				case "changed":
					w.Header().Set("ETag", `"other"`)
				case "wrong-range":
					w.Header().Set("Content-Range", "bytes 1-2/8")
					w.Header().Set("Content-Length", "2")
					w.WriteHeader(206)
					_, _ = w.Write(data[1:3])
					return
				case "wrong-metadata":
					w.Header().Set("X-Amz-Meta-Sha256", checksum(nil))
				case "wrong-body":
					_, _ = io.WriteString(w, "tampered")
					return
				case "truncated":
					_, _ = w.Write(data[:4])
					return
				}
				_, _ = w.Write(data)
			})
			r, e := s.Open(t.Context(), "a/b", 8, digest)
			if e != nil {
				t.Fatal(e)
			}
			defer r.Close()
			if scenario == "wrong-range" {
				_, e = r.ReadAt(make([]byte, 2), 2)
			} else {
				_, e = io.ReadAll(r)
			}
			if e == nil {
				t.Fatal("invalid response accepted")
			}
		})
	}
}

// TestMultipartUpload checks bounded parts, checksum validation, cleanup and completion.
func TestMultipartUpload(t *testing.T) {
	data := bytes.Repeat([]byte{0x7f}, int(partSize)+37)
	digest := checksum(data)
	for _, scenario := range []string{"success", "part-error", "mismatch", "collision"} {
		t.Run(scenario, func(t *testing.T) {
			var mu sync.Mutex
			var started, aborted, completed, parts int
			s := testStore(t, func(w http.ResponseWriter, r *http.Request) {
				mu.Lock()
				defer mu.Unlock()
				q := r.URL.Query()
				switch {
				case r.Method == "POST" && q.Has("uploads"):
					started++
					if r.Header.Get("X-Amz-Meta-Sha256") == "" || r.Header.Get("X-Amz-Checksum-Algorithm") != "SHA256" {
						t.Error("multipart initiation lacks metadata")
					}
					_, _ = io.WriteString(w, `<InitiateMultipartUploadResult><UploadId>testid</UploadId></InitiateMultipartUploadResult>`)
				case r.Method == "PUT" && q.Get("uploadId") == "testid":
					parts++
					if scenario == "part-error" {
						w.WriteHeader(403)
						return
					}
					count := int64(len(data)) - partSize*int64(parts-1)
					if r.ContentLength != min(partSize, count) || q.Get("partNumber") != strconv.Itoa(parts) {
						t.Error("bad part size or index")
					}
					h := sha256.New()
					if _, err := io.Copy(h, r.Body); err != nil {
						t.Error(err)
					}
					sum := base64.StdEncoding.EncodeToString(h.Sum(nil))
					if r.Header.Get("X-Amz-Checksum-Sha256") != sum {
						t.Error("bad part checksum")
					}
					w.Header().Set("ETag", fmt.Sprintf(`"part%d"`, parts))
					w.Header().Set("X-Amz-Checksum-Sha256", sum)
					w.WriteHeader(200)
				case r.Method == "POST" && q.Get("uploadId") == "testid":
					if r.Header.Get("If-None-Match") != "*" {
						t.Error("no completion guard")
					}
					body, _ := io.ReadAll(r.Body)
					if !bytes.Contains(body, []byte("part1")) || !bytes.Contains(body, []byte("part2")) {
						t.Error("missing part information")
					}
					if scenario == "collision" {
						w.WriteHeader(412)
						return
					}
					completed++
					_, _ = io.WriteString(w, `<CompleteMultipartUploadResult><ETag>"final"</ETag></CompleteMultipartUploadResult>`)
				case r.Method == "DELETE" && q.Get("uploadId") == "testid":
					aborted++
					w.WriteHeader(204)
				case r.Method == "HEAD":
					w.Header().Set("ETag", `"final"`)
					w.Header().Set("X-Amz-Meta-Sha256", digest)
					w.Header().Set("Content-Length", strconv.Itoa(len(data)))
					w.WriteHeader(200)
				case r.Method == "GET":
					if r.Header.Get("Range") == "" {
						t.Error("unbounded large object read")
					}
					w.Header().Set("ETag", `"final"`)
					w.Header().Set("X-Amz-Meta-Sha256", digest)
					http.ServeContent(w, r, "file.bin", time.Time{}, bytes.NewReader(data))
				default:
					t.Errorf("unexpected %s", r.Method)
					w.WriteHeader(403)
				}
			})
			want := digest
			if scenario == "mismatch" {
				want = strings.Repeat("a", 64)
			}
			ctx := t.Context()
			err := s.Put(ctx, "a/b", stage(t, data), int64(len(data)), want)
			mu.Lock()
			ok := started == 1 && aborted == 1 && completed == 0 && err != nil
			if scenario == "success" {
				ok = started == 1 && parts == 2 && aborted == 0 && completed == 1 && err == nil
			}
			mu.Unlock()
			if !ok {
				t.Fatalf("unexpected completion/cleanup started=%d parts=%d completed=%d aborted=%d err=%v", started, parts, completed, aborted, err)
			}
			if scenario == "success" {
				r, e := s.Open(ctx, "a/b", int64(len(data)), digest)
				if e != nil {
					t.Fatal(e)
				}
				defer r.Close()
				if n, readErr := io.Copy(io.Discard, r); readErr != nil || n != int64(len(data)) {
					t.Fatal("multipart read", n, readErr)
				}
			}
		})
	}
}
