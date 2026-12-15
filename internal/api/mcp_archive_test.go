package api

import (
	"archive/zip"
	"bytes"
	"encoding/binary"
	"hash/crc32"
	"io/fs"
	"strconv"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

func agentZipFixture(t *testing.T, method uint16, mode fs.FileMode, data []byte, names ...string) []byte {
	t.Helper()
	var buf bytes.Buffer
	w := zip.NewWriter(&buf)
	for _, name := range names {
		h := &zip.FileHeader{Name: name, Method: method}
		if mode != 0 {
			h.SetMode(mode)
		}
		entry, err := w.CreateHeader(h)
		require.NoError(t, err)
		if !strings.HasSuffix(name, "/") {
			_, err = entry.Write(data)
			require.NoError(t, err)
		}
	}
	require.NoError(t, w.Close())
	return buf.Bytes()
}

func TestValidAgentArchive(t *testing.T) {
	valid := func(data []byte) bool { return validAgentArchive(bytes.NewReader(data), int64(len(data))) }
	const file = "Brand assets/Été/Logo.svg"
	content := []byte("a brand mark")
	for _, method := range []uint16{zip.Store, zip.Deflate} {
		data := agentZipFixture(t, method, 0, content, "Brand assets/", file, "Brand assets/Été/", "Other/Logo.svg")
		require.True(t, valid(data))
		require.False(t, valid(data[:len(data)-1]))
		require.False(t, valid(append(data, 1)))
	}
	require.False(t, validAgentArchive(nil, 32))
	require.False(t, validAgentArchive(bytes.NewReader(content), agentZipMaxSize+1))
	require.False(t, valid(append([]byte("PK\x03\x04"), bytes.Repeat([]byte{0}, 60)...)))
	require.False(t, valid(agentZipFixture(t, zip.Store, 0, nil)))
	require.False(t, valid(agentZipFixture(t, zip.Store, 0, nil, "Empty/")))
	for _, mode := range []fs.FileMode{fs.ModeSymlink, fs.ModeSocket, fs.ModeNamedPipe, fs.ModeDevice} {
		require.False(t, valid(agentZipFixture(t, zip.Store, mode, content, file)))
	}
	for _, names := range [][]string{
		{"../escape.png"}, {"./logo.svg"}, {"/absolute.svg"}, {"C:/root.svg"}, {"..\\logo.svg"},
		{"a//b.svg"}, {"folder/../../secret"}, {"a/."}, {"a/\x00.jpg"}, {"\u202efile.svg"}, {"invalid\xff.jpg"},
		{"CON.txt"}, {"art/aux.jpg"}, {"x./logo"}, {"x /logo"}, {"art:alt"}, {strings.Repeat("a/", 32) + "logo"},
		{"a", "a"}, {"a", "A"}, {"Logo.svg", "logo.svg"}, {"Été/img", "E\u0301te\u0301/img"},
		{"images/", "images/", "x"}, {"a", "a/b"}, {"a/b", "a"}, {"a/", "a"}, {"a/b", "A/c"},
	} {
		require.False(t, valid(agentZipFixture(t, zip.Store, 0, content, names...)), names)
	}
}

func TestAgentArchiveIntegrity(t *testing.T) {
	data := agentZipFixture(t, zip.Store, 0, []byte("a brand asset"), "brand/art.jpg")
	central := bytes.Index(data, []byte("PK\x01\x02"))
	descriptor := bytes.Index(data, []byte("PK\x07\x08"))
	require.Positive(t, central)
	require.Positive(t, descriptor)
	for name, offset := range map[string]int{
		"local name": 30, "local flags": 6, "data": 30 + len("brand/art.jpg"),
		"descriptor": descriptor + 4, "central crc": central + 16, "encrypted": central + 8,
		"method": central + 10, "local offset": central + 42, "disk": central + 34, "directory size": len(data) - 10,
	} {
		changed := bytes.Clone(data)
		changed[offset] ^= 1
		require.False(t, validAgentArchive(bytes.NewReader(changed), int64(len(changed))), name)
	}
	// Descriptor-free stored records are valid, but all CRCs including zero must be checked.
	var buf bytes.Buffer
	w := zip.NewWriter(&buf)
	h := &zip.FileHeader{Name: "logo", Method: zip.Store, CompressedSize64: 1, UncompressedSize64: 1, CRC32: crc32.ChecksumIEEE([]byte("a"))}
	file, err := w.CreateRaw(h)
	require.NoError(t, err)
	_, err = file.Write([]byte("a"))
	require.NoError(t, err)
	require.NoError(t, w.Close())
	raw := buf.Bytes()
	require.True(t, validAgentArchive(bytes.NewReader(raw), int64(len(raw))))
	binary.LittleEndian.PutUint32(raw[14:], 0)
	binary.LittleEndian.PutUint32(raw[bytes.Index(raw, []byte("PK\x01\x02"))+16:], 0)
	require.False(t, validAgentArchive(bytes.NewReader(raw), int64(len(raw))))
}

func TestAgentArchiveLimits(t *testing.T) {
	names := make([]string, agentZipMaxEntries+1)
	for i := range names {
		names[i] = strconv.Itoa(i)
	}
	data := agentZipFixture(t, zip.Store, 0, nil, names...)
	require.False(t, validAgentArchive(bytes.NewReader(data), int64(len(data))))
	data = agentZipFixture(t, zip.Deflate, 0, make([]byte, (1<<20)+1), "compressed.bin")
	require.False(t, validAgentArchive(bytes.NewReader(data), int64(len(data))))
}
