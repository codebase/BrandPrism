package entity

import (
	"time"

	"gorm.io/gorm"
)

const (
	AssetDeliveryNoLinks  = "no_links"
	AssetDeliveryTeamOnly = "team_only"
)

// ValidRightsWindow validates the optional first and last days of permitted use.
func (a *Asset) ValidRightsWindow() bool {
	for _, day := range []string{a.StartsAt, a.ExpiresAt} {
		if day != "" {
			if _, err := time.Parse(time.DateOnly, day); err != nil {
				return false
			}
		}
	}
	return a.StartsAt == "" || a.ExpiresAt == "" || a.StartsAt <= a.ExpiresAt
}

// RightsActive uses inclusive UTC calendar dates.
func (a *Asset) RightsActive(day string) bool {
	return a.ValidRightsWindow() && (a.StartsAt == "" || a.StartsAt <= day) && (a.ExpiresAt == "" || a.ExpiresAt >= day)
}

// AgentAccessAllowed narrows the caller's existing permissions. Unrecognized policies deny access.
func (a *Asset) AgentAccessAllowed(day string, managed bool) bool {
	return a.RightsActive(day) && (a.Delivery == "" || managed && a.Delivery == AssetDeliveryNoLinks)
}

// rightsColumn supports the assets table and its alias in version queries.
func rightsColumn(alias, name string) string {
	switch alias {
	case "":
		return name
	case "a":
		return "a." + name
	default:
		panic("unsupported asset table alias")
	}
}

// AssetRightsActiveSQL mirrors RightsActive, including assets predating the start date column.
func AssetRightsActiveSQL(alias, day string) func(*gorm.DB) *gorm.DB {
	start, end := rightsColumn(alias, "starts_at"), rightsColumn(alias, "expires_at")
	return func(q *gorm.DB) *gorm.DB {
		return q.Where("("+start+" IS NULL OR "+start+" = '' OR "+start+" <= ?) AND ("+end+" = '' OR "+end+" >= ?)", day, day)
	}
}

// AssetAgentDeliverySQL filters before counts, pagination or file reads. Only explicitly
// managed agents may receive no_links assets. Older rows have NULL delivery.
func AssetAgentDeliverySQL(alias string, managed bool) func(*gorm.DB) *gorm.DB {
	col := rightsColumn(alias, "delivery")
	return func(q *gorm.DB) *gorm.DB {
		if managed {
			return q.Where("("+col+" IS NULL OR "+col+" = '' OR "+col+" = ?)", AssetDeliveryNoLinks)
		}
		return q.Where("(" + col + " IS NULL OR " + col + " = '')")
	}
}
