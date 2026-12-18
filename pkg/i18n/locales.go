package i18n

import (
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/leonelquinteros/gotext"

	"github.com/photoprism/photoprism/pkg/clean"
)

// Locale represents a language/region tag (e.g., "en", "pt_BR").
type Locale string

const (
	// German locale.
	German Locale = "de"
	// English locale.
	English Locale = "en"
	// Spanish locale.
	Spanish Locale = "es"
	// French locale.
	French Locale = "fr"
	// Dutch locale.
	Dutch Locale = "nl"
	// Polish locale.
	Polish Locale = "pl"
	// Portuguese locale.
	Portuguese Locale = "pt"
	// BrazilianPortuguese locale.
	BrazilianPortuguese Locale = "pt_BR"
	// Russian locale.
	Russian Locale = "ru"
	// ChineseSimplified locale.
	ChineseSimplified Locale = "zh"
	// ChineseTraditional locale.
	ChineseTraditional Locale = "zh_TW"
	// Default locale used when none is supplied.
	Default = English
)

// catalogDomain is the gotext domain, and so the base name of each catalog file.
const catalogDomain = "default"

var catalogFiles = []string{
	catalogDomain + ".po", catalogDomain + ".mo",
	"LC_MESSAGES/" + catalogDomain + ".po", "LC_MESSAGES/" + catalogDomain + ".mo",
}

var localeDir = "../../assets/locales"
var locale = Default

// SetDir sets the path to the locales directory.
func SetDir(dir string) {
	localeDir = dir
}

// SetLocale sets the current locale to the first of ll_CC and ll that has a catalog, or else the default.
// A language alias such as "ku" selects the catalog of the language it stands for.
func SetLocale(loc string) {
	locale = catalogLocale(clean.LocaleAlias(clean.Locale(loc, "")))

	// Restrict the actual loader as well as discovery. gotext can otherwise
	// probe a different language while it looks for a matching file.
	selected := gotext.NewLocaleFS(string(locale), catalogFS{localeDir, string(locale)})
	selected.AddDomain(catalogDomain)
	gotext.SetLocales([]*gotext.Locale{selected})
}

// catalogLocale returns the first of the normalized locale and its language subtag that has a catalog,
// or Default otherwise. Passing gotext only names with a catalog keeps it from retrying the first two letters.
func catalogLocale(loc string) Locale {
	if loc == "" || clean.Locale(loc, "") != loc {
		return Default
	}

	candidates := []string{loc}

	if lang, _, found := strings.Cut(loc, "_"); found {
		candidates = append(candidates, lang)
	}

	for _, c := range candidates {
		if hasCatalog(localeDir, c) {
			return Locale(c)
		}
	}

	return Default
}

type catalogFS struct {
	base, lang string
}

// Open exposes only the selected language's regular translation files.
func (c catalogFS) Open(name string) (fs.File, error) {
	lang, file, ok := strings.Cut(name, "/")
	if !ok || lang == "" || lang != c.lang || clean.Locale(lang, "") != lang {
		return nil, fs.ErrNotExist
	}
	if !slices.Contains(catalogFiles, file) {
		return nil, fs.ErrNotExist
	}
	root, err := os.OpenRoot(c.base)
	if err != nil {
		return nil, err
	}
	defer root.Close()
	local := filepath.FromSlash(name)
	info, err := root.Lstat(local)
	if err != nil || !info.Mode().IsRegular() {
		return nil, fs.ErrNotExist
	}
	return root.Open(local)
}

func hasCatalog(base, lang string) bool {
	catalogs := catalogFS{base, lang}
	for _, file := range catalogFiles {
		if f, err := catalogs.Open(lang + "/" + file); err == nil {
			_ = f.Close()
			return true
		}
	}

	return false
}

// Locale returns the string value of the locale.
func (l Locale) Locale() string {
	return string(l)
}
