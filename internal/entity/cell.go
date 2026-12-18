package entity

import (
	"strings"
	"time"

	"github.com/photoprism/photoprism/pkg/geo/s2"
	"github.com/photoprism/photoprism/pkg/txt"
)

// Cell represents an S2 cell with reverse-geocoded metadata and a linked place.
type Cell struct {
	ID           string    `gorm:"type:bytes;size:42;primaryKey;autoIncrement:false;" json:"ID" yaml:"ID"`
	CellName     string    `gorm:"size:200;" json:"Name" yaml:"Name,omitempty"`
	CellStreet   string    `gorm:"size:100;" json:"Street" yaml:"Street,omitempty"`
	CellPostcode string    `gorm:"size:50;" json:"Postcode" yaml:"Postcode,omitempty"`
	CellCategory string    `gorm:"size:50;" json:"Category" yaml:"Category,omitempty"`
	PlaceID      string    `gorm:"type:bytes;size:42;default:'zz'" json:"-" yaml:"PlaceID"`
	Place        *Place    `gorm:"-:migration" json:"Place" yaml:"-"`
	CreatedAt    time.Time `json:"CreatedAt" yaml:"-"`
	UpdatedAt    time.Time `json:"UpdatedAt" yaml:"-"`
}

// ensurePlace loads or synthesizes the related place so callers can safely
// access place-derived fields even when the association was not preloaded.
func (m *Cell) ensurePlace() *Place {
	if m.Place != nil {
		return m.Place
	}

	if m.PlaceID == "" || m.PlaceID == UnknownPlace.ID {
		m.Place = &UnknownPlace
		return m.Place
	}

	if place := FindPlace(m.PlaceID); place != nil {
		m.Place = place
		return m.Place
	}

	log.Warnf("cell: place %s for %s is missing", m.PlaceID, m.ID)
	m.Place = &UnknownPlace

	return m.Place
}

// TableName returns the entity table name.
func (Cell) TableName() string {
	return "cells"
}

// UnknownLocation is PhotoPrism's default location.
var UnknownLocation = Cell{
	ID:           UnknownID,
	Place:        &UnknownPlace,
	PlaceID:      UnknownID,
	CellName:     "",
	CellStreet:   "",
	CellPostcode: "",
	CellCategory: "",
}

// CreateUnknownLocation creates the default location if not exists.
func CreateUnknownLocation() {
	UnknownLocation = *FirstOrCreateCell(&UnknownLocation)
}

// NewCell creates a location using a token extracted from coordinate
func NewCell(lat, lng float64) *Cell {
	result := &Cell{}

	result.ID = s2.PrefixedToken(lat, lng)

	return result
}

// Find resolves an existing location from this library. A miss must never
// transmit the cell identifier or create an empty replacement record.
func (m *Cell) Find() error {
	if err := Db().Preload("Place").First(m, "id = ?", m.ID).Error; err != nil {
		return err
	}
	m.ensurePlace()
	return nil
}

// Create inserts a new row to the database.
func (m *Cell) Create() error {
	return Db().Create(m).Error
}

// Save updates the record in the database or inserts a new record if it does not already exist.
func (m *Cell) Save() error {
	return Db().Save(m).Error
}

// Delete removes the entity from the index.
func (m *Cell) Delete() (err error) {
	return UnscopedDb().Delete(m).Error
}

// FirstOrCreateCell fetches an existing row, inserts a new row or nil in case of errors.
func FirstOrCreateCell(m *Cell) *Cell {
	if m.ID == "" {
		log.Errorf("cell: id missing")
		return nil
	}

	if m.PlaceID == "" {
		log.Errorf("cell: place id missing (find or create %s)", m.ID)
		return nil
	}

	result := Cell{}

	if findErr := Db().Where("id = ?", m.ID).Preload("Place").First(&result).Error; findErr == nil {
		return &result
	} else if createErr := m.Create(); createErr == nil {
		return m
	} else if err := Db().Where("id = ?", m.ID).Preload("Place").First(&result).Error; err == nil {
		return &result
	} else {
		log.Errorf("cell: %s (find or create %s)", createErr, m.ID)
	}

	return nil
}

// Keywords returns search keywords for a location.
func (m *Cell) Keywords() (result []string) {
	place := m.ensurePlace()

	result = append(result, txt.Keywords(txt.ReplaceSpaces(m.District(), "-"))...)
	result = append(result, txt.Keywords(txt.ReplaceSpaces(m.City(), "-"))...)
	result = append(result, txt.Keywords(txt.ReplaceSpaces(m.State(), "-"))...)
	result = append(result, txt.Keywords(txt.ReplaceSpaces(m.CountryName(), "-"))...)
	result = append(result, txt.Keywords(m.Name())...)
	result = append(result, txt.Keywords(m.Street())...)
	result = append(result, txt.Keywords(m.Category())...)
	result = append(result, txt.Words(place.PlaceKeywords)...)

	result = txt.UniqueWords(result)

	return result
}

// Unknown checks if the location has no id
func (m *Cell) Unknown() bool {
	return m.ID == "" || m.ID == UnknownLocation.ID
}

// Name returns name of location
func (m *Cell) Name() string {
	return m.CellName
}

// NoName checks if the location has no name
func (m *Cell) NoName() bool {
	return m.CellName == ""
}

// Street returns the street name if any.
func (m *Cell) Street() string {
	return m.CellStreet
}

// NoStreet checks if the location has a street.
func (m *Cell) NoStreet() bool {
	return m.CellStreet == ""
}

// Postcode returns the postcode if any.
func (m *Cell) Postcode() string {
	return m.CellPostcode
}

// NoPostcode checks if the location has a postcode.
func (m *Cell) NoPostcode() bool {
	return m.CellPostcode == ""
}

// Category returns the location category
func (m *Cell) Category() string {
	return m.CellCategory
}

// NoCategory checks id the location has no category
func (m *Cell) NoCategory() bool {
	return m.CellCategory == ""
}

// Label returns the location place label
func (m *Cell) Label() string {
	return m.ensurePlace().Label()
}

// District returns the district name if any.
func (m *Cell) District() string {
	return m.ensurePlace().District()
}

// City returns the location city name if any.
func (m *Cell) City() string {
	return m.ensurePlace().City()
}

// LongCity checks if the city name is more than 16 char
func (m *Cell) LongCity() bool {
	return len(m.City()) > 16
}

// NoCity checks if the location has no city
func (m *Cell) NoCity() bool {
	return m.City() == ""
}

// CityContains checks if the location city contains the text string
func (m *Cell) CityContains(text string) bool {
	return strings.Contains(text, m.City())
}

// State returns the location place state
func (m *Cell) State() string {
	return m.ensurePlace().State()
}

// NoState checks if the location place has no state
func (m *Cell) NoState() bool {
	return m.State() == ""
}

// CountryCode returns the location place country code
func (m *Cell) CountryCode() string {
	return m.ensurePlace().CountryCode()
}

// CountryName returns the location place country name
func (m *Cell) CountryName() string {
	return m.ensurePlace().CountryName()
}
