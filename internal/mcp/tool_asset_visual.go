package mcp

import (
	"cmp"
	"errors"
	"slices"
	"strings"
	"unicode"

	"gorm.io/gorm"

	"github.com/photoprism/photoprism/internal/ai/classify"
	"github.com/photoprism/photoprism/internal/entity"
)

// visualAliases groups common creative vocabulary alongside the local classification rules.
var visualAliases = func() map[string]string {
	aliases := make(map[string]string)
	for _, group := range []string{
		"logo logotype wordmark brandmark emblem monogram mark",
		"icon pictogram glyph symbol", "illustration drawing sketch artwork",
		"banner hero header masthead", "background backdrop wallpaper",
		"product packshot packaging merchandise", "portrait headshot profile",
		"horizontal landscape wide panoramic panorama", "vertical upright tall",
		"minimal minimalist minimalistic simple clean understated",
		"luxury luxurious premium elegant sophisticated upscale",
		"playful fun cheerful joyful happy", "bold vibrant colorful colourful vivid bright",
		"quiet peaceful calm serene tranquil relaxing", "vintage retro nostalgic",
		"soft pastel muted subtle", "dark moody dramatic", "monochrome grayscale greyscale",
		"red scarlet crimson burgundy", "green emerald sage olive",
		"blue navy cobalt azure indigo", "teal turquoise cyan aqua",
		"purple violet lavender lilac", "yellow gold golden", "gray grey charcoal silver",
		"beach coast coastal coastline shore seaside shoreline seashore oceanfront",
		"ocean sea marine seascape", "sunset dusk twilight sundown", "sunrise dawn morning",
		"forest woodland wooded wood", "mountain alpine peak summit",
		"city urban downtown skyline cityscape", "outdoor nature natural wilderness",
		"person people human", "team staff colleague coworker group",
		"office workplace workspace", "meeting collaboration teamwork",
		"child kid children", "car automobile auto", "bicycle bike cycling",
		"food meal dish cuisine", "drink beverage", "coffee espresso latte",
	} {
		words := strings.Fields(group)
		for _, word := range words {
			aliases[word] = words[0]
		}
	}
	return aliases
}()

// visualWord folds common English plurals while preserving whole-word matches in other languages.
func visualWord(word string) string {
	if len(word) > 4 && strings.HasSuffix(word, "ies") {
		return strings.TrimSuffix(word, "ies") + "y"
	}
	if strings.HasSuffix(word, "ches") || strings.HasSuffix(word, "shes") || strings.HasSuffix(word, "sses") || strings.HasSuffix(word, "xes") {
		return strings.TrimSuffix(word, "es")
	}
	if len(word) > 3 && !strings.HasSuffix(word, "ss") && !strings.HasSuffix(word, "us") && !strings.HasSuffix(word, "is") {
		return strings.TrimSuffix(word, "s")
	}
	return word
}

// visualConcept maps aliases to one key so repeated synonyms cannot boost the rank.
func visualConcept(word string) string {
	if key := visualAliases[word]; key != "" {
		return key
	}
	return word
}

// visualSeparator keeps Unicode letters and numbers together across punctuation and formatting.
func visualSeparator(r rune) bool { return !unicode.IsLetter(r) && !unicode.IsNumber(r) }

type visualQuery map[string]string

// parseVisualQuery extracts a short set of distinct concepts from a natural-language request.
func parseVisualQuery(text string) (visualQuery, error) {
	text, err := validateString("visual_query", text)
	if err != nil {
		return nil, err
	}
	terms := make(visualQuery)
	for word := range strings.FieldsFuncSeq(text, visualSeparator) {
		word = visualWord(word)
		switch word {
		case "a", "an", "and", "or", "at", "in", "of", "on", "by", "from", "to", "for", "with", "the", "that", "is", "some", "our", "me", "please",
			"show", "find", "looking", "like", "featuring", "feeling", "feel", "style", "vibe", "asset", "image", "photo", "picture", "shot", "visual", "file":
			continue
		}
		terms[visualConcept(word)] = word
	}
	if len(terms) == 0 || len(terms) > 12 {
		return nil, errors.New("visual_query needs 1 to 12 distinct concepts")
	}
	return terms, nil
}

// score ranks concept coverage first, then exact words. A tag repeated in a caption scores once.
func (q visualQuery) score(fields ...string) int {
	hits := make(map[string]int)
	match := func(word string, direct bool) {
		key := visualConcept(word)
		if term, ok := q[key]; ok {
			if direct && word == term {
				hits[key] = 2
			} else if hits[key] == 0 {
				hits[key] = 1
			}
		}
	}
	for _, field := range fields {
		for token := range strings.FieldsFuncSeq(strings.ToLower(field), visualSeparator) {
			word := visualWord(token)
			match(word, true)
			if rule, ok := classify.Rules[word]; ok && rule.Threshold < 1 {
				match(rule.Label, false)
				for _, category := range rule.Categories {
					match(category, false)
				}
			}
		}
	}
	score := len(hits) * len(q)
	for _, weight := range hits {
		score += weight
	}
	return score
}

// visualAssets ranks authorized current revisions before pagination, keeping only version IDs and scores.
// The second query reuses every filter and drops revisions that changed during ranking.
func visualAssets(db *gorm.DB, text string, limit, offset int) ([]entity.Asset, error) {
	query, err := parseVisualQuery(text)
	if err != nil {
		return nil, err
	}
	db = db.Where("asset_type IN ?", []entity.AssetType{entity.AssetTypeImage, entity.AssetTypeVector, entity.AssetTypeVideo}).
		Where("EXISTS (SELECT 1 FROM asset_versions v WHERE v.asset_id = assets.asset_uid AND v.version_uid = assets.version_uid AND v.version_number = assets.version)")
	rows, err := db.Session(&gorm.Session{}).
		Select("version_uid, COALESCE(asset_title,''), COALESCE(keywords,''), COALESCE(asset_caption,'')").
		Order("updated_at DESC, id DESC").Rows()
	if err != nil {
		return nil, errDAMQuery
	}
	defer rows.Close()
	type match struct {
		version string
		score   int
	}
	var matches []match
	for rows.Next() {
		var version, title, keywords, caption string
		if err = rows.Scan(&version, &title, &keywords, &caption); err != nil {
			return nil, errDAMQuery
		}
		if score := query.score(title, keywords, caption); score > 0 {
			matches = append(matches, match{version, score})
		}
	}
	if rows.Err() != nil {
		return nil, errDAMQuery
	}
	if offset >= len(matches) {
		return nil, nil
	}
	slices.SortStableFunc(matches, func(a, b match) int { return cmp.Compare(b.score, a.score) })
	page, _ := pageOf(matches, limit+1, offset)
	ids := make([]string, len(page))
	order := make(map[string]int, len(page))
	for i, item := range page {
		ids[i], order[item.version] = item.version, i
	}
	var result []entity.Asset
	if db.Where("version_uid IN ?", ids).Find(&result).Error != nil {
		return nil, errDAMQuery
	}
	slices.SortFunc(result, func(a, b entity.Asset) int { return cmp.Compare(order[a.VersionUID], order[b.VersionUID]) })
	return result, nil
}
