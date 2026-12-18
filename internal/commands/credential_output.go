package commands

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"strings"

	"github.com/urfave/cli/v2"

	"github.com/photoprism/photoprism/internal/service/cluster"
	"github.com/photoprism/photoprism/pkg/clean"
	"github.com/photoprism/photoprism/pkg/fs"
)

// credentialsFileFlag selects a private handoff for new cluster credentials.
func credentialsFileFlag() cli.Flag {
	return &cli.StringFlag{Name: "credentials-file", Usage: "write the full JSON response to a new private `FILE`"}
}

// privateOutput holds a new file open across a credential change.
type privateOutput struct {
	dir  *os.Root
	file *os.File
	name string
}

// reservePrivateOutput refuses an existing file or link before any credentials are replaced.
func reservePrivateOutput(path string) (*privateOutput, error) {
	if strings.TrimSpace(path) == "" || path == "-" || strings.HasSuffix(path, string(filepath.Separator)) {
		return nil, cli.Exit("specify a new file in a private directory", 2)
	}
	dir, err := os.OpenRoot(filepath.Dir(path))
	if err != nil {
		return nil, cli.Exit("cannot open the private output directory", 1)
	}
	name := filepath.Base(path)
	f, err := dir.OpenFile(name, os.O_WRONLY|os.O_CREATE|os.O_EXCL, fs.ModeSecretFile)
	if err != nil {
		_ = dir.Close()
		return nil, cli.Exit("cannot create private output, choose an unused filename in a writable directory", 1)
	}
	out := &privateOutput{dir: dir, file: f, name: name}
	if !out.private() {
		out.close()
		return nil, cli.Exit("private output requires an owner-only regular file", 1)
	}
	return out, nil
}

// close removes an unused reservation on failure.
func (out *privateOutput) close() {
	if out == nil {
		return
	}
	defer out.dir.Close()
	if out.file == nil {
		return
	}
	original, err := out.file.Stat()
	_ = out.file.Close()
	if err == nil {
		if current, statErr := out.dir.Lstat(out.name); statErr == nil && os.SameFile(original, current) {
			_ = out.dir.Remove(out.name)
		}
	}
}

// private checks that the reserved name still identifies the same owner-only file.
func (out *privateOutput) private() bool {
	original, err := out.file.Stat()
	if err != nil {
		return false
	}
	current, err := out.dir.Lstat(out.name)
	return err == nil && os.SameFile(original, current) && current.Mode().IsRegular() && current.Mode().Perm() == fs.ModeSecretFile
}

// save checks the file and flushes the credential before reporting success.
func (out *privateOutput) save(data []byte) error {
	failed := errors.New("credential changed but private output failed, check the destination and rotate the credential again")
	if !out.private() {
		return failed
	}
	if _, err := out.file.Write(data); err != nil {
		return failed
	}
	if err := out.file.Sync(); err != nil || !out.private() {
		return failed
	}
	err := out.file.Close()
	out.file = nil
	if err != nil {
		return failed
	}
	return nil
}

// saveRegistration delivers the full API response only to a private file.
func (out *privateOutput) saveRegistration(resp cluster.RegisterResponse) error {
	data, err := json.Marshal(resp)
	if err != nil {
		return errors.New("could not encode the private registration result")
	}
	return out.save(append(data, '\n'))
}

// registrationSummary limits public output to non-secret registration metadata.
func registrationSummary(resp cluster.RegisterResponse) cluster.RegisterResponse {
	resp.Secrets = nil
	resp.Database.Password = ""
	resp.Database.DSN = ""
	resp.Node.Labels = nil
	resp.Node.RedirectURIs = nil
	resp.Node.SiteUrl = clean.UriRedacted(resp.Node.SiteUrl)
	resp.Node.AdvertiseUrl = clean.UriRedacted(resp.Node.AdvertiseUrl)
	resp.JWKSUrl = clean.UriRedacted(resp.JWKSUrl)
	resp.PortalLoginUrl = clean.UriRedacted(resp.PortalLoginUrl)
	return resp
}
