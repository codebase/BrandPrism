/*
Package assetstore provides private, immutable S3 storage for managed files.
The local vault remains the default and is opened by the caller.

Copyright (c) 2026 BrandPrism contributors.

	This program is free software: you can redistribute it and/or modify
	it under Version 3 of the GNU Affero General Public License (the "AGPL"):
	<https://docs.photoprism.app/license/agpl>

	This program is distributed in the hope that it will be useful,
	but WITHOUT ANY WARRANTY; without even the implied warranty of
	MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
	GNU Affero General Public License for more details.
*/
package assetstore

import (
	"context"
	"crypto/sha256"
	"crypto/tls"
	"encoding/hex"
	"errors"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/s3"
)

var (
	errConfig      = errors.New("invalid managed storage configuration")
	errUnavailable = errors.New("managed object storage unavailable")
	errInvalid     = errors.New("managed object invalid or changed")
	dnsLabel       = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$`)
	segment        = regexp.MustCompile(`^[a-zA-Z0-9_-][a-zA-Z0-9._-]*$`)
	objectID       = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,64}/[a-zA-Z0-9_-]{1,64}$`)
	digestHex      = regexp.MustCompile(`^[a-f0-9]{64}$`)
)

// Store selects the backend for new writes. Changing Backend to local does
// not invalidate existing S3 revisions when the bucket is still configured.
type Store struct {
	Backend string
	binding string
	bucket  string
	prefix  string
	client  *s3.Client
}

// Binding identifies the configured location independently of the credentials.
// A location mismatch must never silently reroute reads or deletes.
func (s *Store) Binding() string {
	if s == nil {
		return ""
	}
	return s.binding
}

type settings struct {
	backend, endpoint, region, bucket, prefix, pathStyle string
	accessFile, secretFile, tokenFile                    string
}

var current struct {
	sync.Mutex
	options settings
	store   Store
}

// Current caches a client by configuration, without caching the contents of secret files.
func Current() (*Store, error) {
	o := settings{
		backend:    os.Getenv("BRANDPRISM_ASSET_STORAGE"),
		endpoint:   os.Getenv("BRANDPRISM_S3_ENDPOINT"),
		region:     os.Getenv("BRANDPRISM_S3_REGION"),
		bucket:     os.Getenv("BRANDPRISM_S3_BUCKET"),
		prefix:     os.Getenv("BRANDPRISM_S3_PREFIX"),
		pathStyle:  os.Getenv("BRANDPRISM_S3_PATH_STYLE"),
		accessFile: os.Getenv("BRANDPRISM_S3_ACCESS_KEY_ID_FILE"),
		secretFile: os.Getenv("BRANDPRISM_S3_SECRET_ACCESS_KEY_FILE"),
		tokenFile:  os.Getenv("BRANDPRISM_S3_SESSION_TOKEN_FILE"),
	}
	if o.backend == "" {
		o.backend = "local"
	}
	if o == (settings{backend: "local"}) {
		return &Store{Backend: "local"}, nil
	}
	current.Lock()
	defer current.Unlock()
	if current.options != o {
		store, err := o.connect()
		if err != nil {
			return nil, err
		}
		current.options, current.store = o, store
	}
	store := current.store
	return &store, nil
}

// validHost accepts ordinary DNS names and single-label private service names.
func validHost(host string) bool {
	if len(host) > 253 {
		return false
	}
	for _, label := range strings.Split(host, ".") {
		if !dnsLabel.MatchString(label) {
			return false
		}
	}
	return true
}

// origin accepts only an origin URL. HTTP is reserved for local loopback testing.
func origin(raw string) (string, error) {
	if raw == "" {
		return "", nil
	}
	u, err := url.Parse(raw)
	if err != nil || u.User != nil || u.Opaque != "" || strings.ContainsAny(raw, "?#%") || u.Host == "" || strings.HasSuffix(u.Host, ":") || (u.Path != "" && u.Path != "/") {
		return "", errConfig
	}
	host := strings.ToLower(u.Hostname())
	ip, parseErr := netip.ParseAddr(host)
	if (parseErr != nil && !validHost(host)) || (u.Scheme != "https" && !(u.Scheme == "http" && ip.IsLoopback())) {
		return "", errConfig
	}
	if u.Port() != "" {
		n, e := strconv.Atoi(u.Port())
		if e != nil || n <= 0 || n > 65535 {
			return "", errConfig
		}
	}
	return u.Scheme + "://" + strings.ToLower(u.Host), nil
}

// connect deliberately avoids profile, instance, environment and metadata credential discovery.
func (o settings) connect() (Store, error) {
	if o.backend != "local" && o.backend != "s3" || !dnsLabel.MatchString(o.region) ||
		len(o.bucket) < 3 || len(o.bucket) > 63 || !validHost(o.bucket) || net.ParseIP(o.bucket) != nil ||
		(o.pathStyle != "" && o.pathStyle != "true" && o.pathStyle != "false") {
		return Store{}, errConfig
	}
	if o.prefix == "" {
		o.prefix = "brandprism"
	}
	if len(o.prefix) > 512 {
		return Store{}, errConfig
	}
	for _, part := range strings.Split(o.prefix, "/") {
		if !segment.MatchString(part) {
			return Store{}, errConfig
		}
	}
	endpoint, err := origin(o.endpoint)
	if err != nil {
		return Store{}, err
	}
	if _, err = o.credentials(context.Background()); err != nil {
		return Store{}, err
	}
	transport := &http.Transport{
		DialContext:        (&net.Dialer{Timeout: 10 * time.Second, KeepAlive: 30 * time.Second}).DialContext,
		DisableCompression: true, TLSHandshakeTimeout: 10 * time.Second, ResponseHeaderTimeout: 60 * time.Second,
		TLSClientConfig: &tls.Config{MinVersion: tls.VersionTLS12}, MaxIdleConnsPerHost: 8,
		IdleConnTimeout: 60 * time.Second, ExpectContinueTimeout: time.Second,
	}
	opts := s3.Options{
		Region: o.region, UsePathStyle: o.pathStyle == "true",
		Credentials: aws.CredentialsProviderFunc(o.credentials),
		HTTPClient: &http.Client{Transport: transport, Timeout: 5 * time.Minute,
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }},
		RetryMaxAttempts:           2,
		RequestChecksumCalculation: aws.RequestChecksumCalculationWhenRequired,
		ResponseChecksumValidation: aws.ResponseChecksumValidationWhenRequired,
	}
	if endpoint != "" {
		opts.BaseEndpoint = aws.String(endpoint)
	}
	id := sha256.Sum256([]byte(strings.Join([]string{endpoint, o.region, o.bucket, o.prefix}, "\x00")))
	return Store{Backend: o.backend, binding: hex.EncodeToString(id[:16]), bucket: o.bucket, prefix: o.prefix + "/", client: s3.New(opts)}, nil
}

// secret reads a bounded regular file without logging its path or contents.
func secret(name string) (string, error) {
	if !filepath.IsAbs(name) {
		return "", errConfig
	}
	info, err := os.Stat(name)
	if err != nil || !info.Mode().IsRegular() || info.Size() == 0 || info.Size() > 8192 {
		return "", errConfig
	}
	f, err := os.Open(name)
	if err != nil {
		return "", errConfig
	}
	defer f.Close()
	b, err := io.ReadAll(io.LimitReader(f, 8193))
	value := strings.TrimSpace(string(b))
	if err != nil || len(b) > 8192 || value == "" || strings.IndexFunc(value, func(r rune) bool { return r < 33 || r > 126 }) >= 0 {
		return "", errConfig
	}
	return value, nil
}

// credentials reads mounted keys per request so rotation does not require restarting the app.
func (o settings) credentials(_ context.Context) (aws.Credentials, error) {
	access, err := secret(o.accessFile)
	if err != nil {
		return aws.Credentials{}, err
	}
	key, err := secret(o.secretFile)
	if err != nil {
		return aws.Credentials{}, err
	}
	token := ""
	if o.tokenFile != "" {
		if token, err = secret(o.tokenFile); err != nil {
			return aws.Credentials{}, err
		}
	}
	return aws.Credentials{AccessKeyID: access, SecretAccessKey: key, SessionToken: token, Source: "managed storage"}, nil
}

// validKey excludes caller paths, user filenames and encoded path separators.
func (s *Store) validKey(key string) bool {
	return s != nil && s.client != nil && objectID.MatchString(key)
}

// failure masks request URLs, SDK diagnostic text, XML and credential information.
func failure(ctx context.Context) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	return errUnavailable
}
