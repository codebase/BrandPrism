package entity

import (
	"sync"
	"testing"
	"time"
)

// TestEntity is an entity dedicated to test database management functionality.
type TestEntity struct {
	ID        string    `gorm:"type:bytes;size:42;primaryKey;autoIncrement:false;" json:"TestID" yaml:"TestID"`
	TestLabel string    `gorm:"size:400;uniqueIndex;" json:"Label" yaml:"Label"`
	TestCount int       `gorm:"default:1;size:32" json:"Count" yaml:"-"`
	CreatedAt time.Time `json:"CreatedAt" yaml:"-"`
	UpdatedAt time.Time `json:"UpdatedAt" yaml:"-"`
}

// TableName returns the entity table name.
func (TestEntity) TableName() string {
	return "test_ignore"
}

// TestDbProviderConcurrentAccess exercises the error logger's reads during database registration and shutdown.
func TestDbProviderConcurrentAccess(t *testing.T) {
	WaitForAsyncJobs()
	original := dbProvider()
	want := Db()
	if want == nil {
		t.Fatal("expected the test database to be open")
	}
	defer SetDbProvider(original)

	SetDbProvider(nil)
	if HasDbProvider() || Db() != nil {
		t.Fatal("clearing the provider left a database visible")
	}

	const iterations = 1000
	var writer sync.WaitGroup
	writer.Go(func() {
		for range iterations {
			SetDbProvider(nil)
			SetDbProvider(original)
		}
	})

	for range iterations {
		// The provider can change between the two reads.
		_ = HasDbProvider()
		if got := Db(); got != nil && got != want {
			t.Errorf("unexpected database %p", got)
			break
		}
	}

	writer.Wait()
	if !HasDbProvider() || Db() != want {
		t.Fatal("the registered database is unavailable")
	}
}
