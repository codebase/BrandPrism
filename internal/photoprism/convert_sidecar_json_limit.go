package photoprism

import "github.com/photoprism/photoprism/internal/meta"

// jsonOutputBuffer bounds command output while optionally refusing excess bytes.
type jsonOutputBuffer struct {
	data        []byte
	limit       int64
	failOnLimit bool
	exceeded    bool
}

// Write captures at most the configured limit and reports or discards overflow.
func (b *jsonOutputBuffer) Write(p []byte) (int, error) {
	n := len(p)
	stored := len(b.data)
	remaining := max(b.limit, 0) - int64(stored)

	if int64(n) > remaining {
		b.data = append(b.data, p[:max(remaining, 0)]...)
		b.exceeded = true

		if b.failOnLimit {
			return len(b.data) - stored, meta.ErrJSONFileTooLarge
		}

		return n, nil
	}

	b.data = append(b.data, p...)
	return n, nil
}
