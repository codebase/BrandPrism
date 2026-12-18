package config

import "github.com/photoprism/photoprism/pkg/clean"

const legacyPlacesLocale = "local"

// GeoApi reports no external geocoding provider, even with legacy settings.
func (c *Config) GeoApi() string {
	return ""
}

// PlacesLocale reads the saved locale for compatibility with older configuration files.
func (c *Config) PlacesLocale() string {
	return clean.WebLocale(c.options.PlacesLocale, legacyPlacesLocale)
}
