package workers

import (
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/photoprism/photoprism/internal/config"
	"github.com/photoprism/photoprism/internal/entity"
	"github.com/photoprism/photoprism/internal/mutex"
)

// isolateShareAccounts keeps the expired share in the seeded remote account
// out of the worker queue while the test exercises its own account.
func isolateShareAccounts(t *testing.T) {
	t.Helper()

	var ids []uint
	require.NoError(t, entity.Db().Model(&entity.Service{}).Where("acc_share = TRUE").Pluck("id", &ids).Error)
	if len(ids) == 0 {
		return
	}

	require.NoError(t, entity.Db().Model(&entity.Service{}).Where("id IN ?", ids).UpdateColumn("acc_share", false).Error)
	t.Cleanup(func() {
		assert.NoError(t, entity.Db().Model(&entity.Service{}).Where("id IN ?", ids).UpdateColumn("acc_share", true).Error)
	})
}

func TestNewShare(t *testing.T) {
	conf := config.TestConfig()

	worker := NewShare(conf)

	assert.IsType(t, &Share{}, worker)
}

func TestShare_Start(t *testing.T) {
	isolateShareAccounts(t)

	conf := config.TestConfig()

	worker := NewShare(conf)

	assert.IsType(t, &Share{}, worker)

	if err := mutex.ShareWorker.Start(); err != nil {
		t.Fatal(err)
	}

	if err := worker.Start(); err == nil {
		t.Fatal("error expected")
	}

	mutex.ShareWorker.Stop()

	if err := worker.Start(); err != nil {
		t.Fatal(err)
	}
}
