package api

import (
	"archive/zip"
	"bufio"
	"bytes"
	"compress/flate"
	"encoding/binary"
	"hash/crc32"
	"io"
	"io/fs"
	"regexp"
	"slices"
	"strings"
	"unicode"

	"golang.org/x/text/cases"
	"golang.org/x/text/unicode/norm"
)

const (
	agentZipMaxSize     = 32 << 20
	agentZipMaxEntries  = 10000
	agentZipMaxExpanded = 2 << 30
	agentZipMaxMetadata = 16 << 20
)

var agentZipDevice = regexp.MustCompile("(?i)^(con|prn|aux|nul|conin\\$|conout\\$|com[0-9¹²³]|lpt[0-9¹²³]) *(\\.|$)")

type agentZipNode struct {
	name     string
	explicit bool
	children map[string]*agentZipNode
}

// add rejects aliases and file/directory conflicts even when the directory was implicit.
func (n *agentZipNode) add(name string, dir bool) bool {
	path := strings.TrimSuffix(name, "/")
	if len(name) > 1024 || !fs.ValidPath(path) || strings.Count(path, "/") >= 32 {
		return false
	}
	fold := cases.Fold()
	for part := range strings.SplitSeq(path, "/") {
		if len(part) > 255 || strings.TrimSpace(part) != part || strings.HasSuffix(part, ".") ||
			strings.ContainsAny(part, "<>:\"\\|?*") || agentZipDevice.MatchString(part) ||
			strings.ContainsFunc(part, func(r rune) bool { return unicode.IsControl(r) || unicode.Is(unicode.Cf, r) }) {
			return false
		}
		key := fold.String(norm.NFC.String(part))
		child := n.children[key]
		if child == nil {
			child = &agentZipNode{name: part}
			n.children[key] = child
		} else if child.name != part || child.explicit && child.children == nil {
			return false
		}
		n = child
		if n.children == nil {
			n.children = make(map[string]*agentZipNode)
		}
	}
	if n.explicit || !dir && len(n.children) != 0 {
		return false
	}
	n.explicit = true
	if !dir {
		n.children = nil
	}
	return true
}

// agentZipDirectory bounds actual central records before zip.NewReader allocates
// them. The ZIP record count alone can wrap at 65536. No ZIP64 or split disks.
func agentZipDirectory(src io.ReaderAt, size int64) ([]int64, int64) {
	tail := make([]byte, min(size, 65535+22))
	if _, err := src.ReadAt(tail, size-int64(len(tail))); err != nil {
		return nil, 0
	}
	u16, u32 := binary.LittleEndian.Uint16, binary.LittleEndian.Uint32
	end := bytes.LastIndex(tail, []byte("PK\x05\x06"))
	if end < 0 || end+22 > len(tail) {
		return nil, 0
	}
	e := tail[end:]
	count, length, start := int(u16(e[10:])), int64(u32(e[12:])), int64(u32(e[16:]))
	if u32(e[4:]) != 0 || int(u16(e[8:])) != count || count < 1 || count > agentZipMaxEntries ||
		length > agentZipMaxMetadata || start+length != size-int64(len(e)) || int(u16(e[20:])) != len(e)-22 {
		return nil, 0
	}
	offsets := make([]int64, count)
	r := bufio.NewReader(io.NewSectionReader(src, start, length))
	var h [46]byte
	for i := range offsets {
		if _, err := io.ReadFull(r, h[:]); err != nil || u32(h[:]) != 0x02014b50 || u16(h[34:]) != 0 || u16(h[28:]) > 1024 {
			return nil, 0
		}
		offsets[i] = int64(u32(h[42:]))
		if _, err := r.Discard(int(u16(h[28:])) + int(u16(h[30:])) + int(u16(h[32:]))); err != nil {
			return nil, 0
		}
	}
	if _, err := r.ReadByte(); err != io.EOF {
		return nil, 0
	}
	return offsets, start
}

// agentZipExtras excludes alternative names, links, ZIP64 and encrypted fields.
func agentZipExtras(extra []byte, name string) bool {
	for len(extra) > 0 {
		if len(extra) < 4 {
			return false
		}
		id, size := binary.LittleEndian.Uint16(extra), int(binary.LittleEndian.Uint16(extra[2:]))
		extra = extra[4:]
		if size > len(extra) {
			return false
		}
		switch id {
		case 0x0001, 0x0017, 0x9901, 0x756e:
			return false
		case 0x000d:
			if size > 12 {
				return false
			}
		case 0x7075:
			if size < 5 || extra[0] != 1 || binary.LittleEndian.Uint32(extra[1:]) != crc32.ChecksumIEEE([]byte(name)) || string(extra[5:size]) != name {
				return false
			}
		}
		extra = extra[size:]
	}
	return true
}

// agentZipLocal checks the local name and metadata match the central record,
// including the optional trailing data descriptor. No gaps or overlapping data.
func agentZipLocal(src io.ReaderAt, f *zip.File, pos, next int64) bool {
	u16, u32 := binary.LittleEndian.Uint16, binary.LittleEndian.Uint32
	var h [30]byte
	if _, err := src.ReadAt(h[:], pos); err != nil || u32(h[:]) != 0x04034b50 || u16(h[4:]) != f.ReaderVersion ||
		u16(h[6:]) != f.Flags || u16(h[8:]) != f.Method || int(u16(h[26:])) != len(f.Name) {
		return false
	}
	n := len(f.Name) + int(u16(h[28:]))
	data := pos + 30 + int64(n)
	end := data + int64(f.CompressedSize)
	trailer := next - end
	desc := f.Flags&8 != 0
	if (desc && trailer != 12 && trailer != 16) || (!desc && trailer != 0) {
		return false
	}
	meta := make([]byte, n)
	if _, err := src.ReadAt(meta, pos+30); err != nil || string(meta[:len(f.Name)]) != f.Name || !agentZipExtras(meta[len(f.Name):], f.Name) {
		return false
	}
	var sizes [12]byte
	binary.LittleEndian.PutUint32(sizes[:], f.CRC32)
	binary.LittleEndian.PutUint32(sizes[4:], f.CompressedSize)
	binary.LittleEndian.PutUint32(sizes[8:], f.UncompressedSize)
	if !desc {
		return bytes.Equal(h[14:26], sizes[:])
	}
	for i := 0; i < 12; i += 4 {
		if value := u32(h[14+i:]); value != 0 && value != u32(sizes[i:]) {
			return false
		}
	}
	var tail [16]byte
	if _, err := src.ReadAt(tail[:trailer], end); err != nil || trailer == 16 && u32(tail[:]) != 0x08074b50 {
		return false
	}
	return bytes.Equal(tail[trailer-12:trailer], sizes[:])
}

// agentZipPayload streams through a single scratch buffer, including empty
// directories. Check the entire compressed range and CRC even for a zero CRC.
func agentZipPayload(f *zip.File, scratch []byte) bool {
	raw, err := f.OpenRaw()
	if err != nil {
		return false
	}
	stream := bufio.NewReader(raw)
	var r io.Reader = stream
	if f.Method == zip.Deflate {
		inflater := flate.NewReader(stream)
		defer inflater.Close()
		r = inflater
	}
	checksum := crc32.NewIEEE()
	n, err := io.CopyBuffer(checksum, io.LimitReader(r, int64(f.UncompressedSize)+1), scratch)
	if err != nil || n != int64(f.UncompressedSize) || checksum.Sum32() != f.CRC32 {
		return false
	}
	_, err = stream.ReadByte()
	return err == io.EOF
}

// validAgentArchive verifies a classic ZIP retained as one opaque review asset.
// Member names never reach the filesystem. Nested archives are never opened.
func validAgentArchive(src io.ReaderAt, size int64) bool {
	if src == nil || size < 22 || size > agentZipMaxSize {
		return false
	}
	offsets, start := agentZipDirectory(src, size)
	if len(offsets) == 0 {
		return false
	}
	archive, err := zip.NewReader(src, size)
	if err != nil || len(archive.File) != len(offsets) {
		return false
	}
	tree := agentZipNode{children: make(map[string]*agentZipNode)}
	var total uint64
	files := make(map[int64]*zip.File, len(offsets))
	hasFile := false
	for i, f := range archive.File {
		dir := strings.HasSuffix(f.Name, "/")
		mode := f.ExternalAttrs >> 16 & 0xf000
		if f.ReaderVersion > 20 || f.Flags&^0x080e != 0 || f.ExternalAttrs&0x0448 != 0 ||
			(dir && (mode != 0 && mode != 0x4000 || f.UncompressedSize64 != 0 || f.CRC32 != 0)) ||
			(!dir && (mode != 0 && mode != 0x8000 || f.ExternalAttrs&0x10 != 0)) ||
			!tree.add(f.Name, dir) || !agentZipExtras(f.Extra, f.Name) {
			return false
		}
		if (f.Method != zip.Store && f.Method != zip.Deflate) ||
			(f.Method == zip.Store && (f.CompressedSize64 != f.UncompressedSize64 || f.Flags&6 != 0)) ||
			f.CompressedSize64 > agentZipMaxSize || f.UncompressedSize64 > agentZipMaxExpanded-total ||
			f.UncompressedSize64 > max(1<<20, f.CompressedSize64*200) {
			return false
		}
		hasFile = hasFile || !dir
		total += f.UncompressedSize64
		files[offsets[i]] = f
	}
	slices.Sort(offsets)
	if !hasFile || offsets[0] != 0 || len(files) != len(offsets) {
		return false
	}
	offsets = append(offsets, start)
	scratch := make([]byte, 32<<10)
	for i, pos := range offsets[:len(files)] {
		f := files[pos]
		if !agentZipLocal(src, f, pos, offsets[i+1]) || !agentZipPayload(f, scratch) {
			return false
		}
	}
	return true
}
