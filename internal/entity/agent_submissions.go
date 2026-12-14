package entity

import "gorm.io/gorm"

// CurrentAgentSubmissions binds each current version to its submitting agent and owner.
// Callers must restrict the result to the requested version or to the authenticated grant.
func CurrentAgentSubmissions(db *gorm.DB, brand, day string) *gorm.DB {
	return db.Table("assets AS a").
		Joins("JOIN asset_versions AS v ON v.asset_id = a.asset_uid AND v.version_uid = a.version_uid AND v.version_number = a.version AND v.created_by = a.created_by").
		Joins("JOIN brands AS b ON b.brand_uid = a.brand_id AND b.deleted_at IS NULL").
		Joins("JOIN agent_activities AS act ON act.version_uid = a.version_uid AND act.asset_uid = a.asset_uid AND act.outcome = ? AND act.action IN ?", "allowed", []string{"upload_asset", "create_asset_version"}).
		Joins("JOIN agent_policies AS p ON p.client_uid = act.client_uid AND p.brand_uid = a.brand_id AND p.disabled = ? AND p.assets = ? AND p.submit = ?", false, true, true).
		Joins("JOIN auth_clients AS c ON c.client_uid = p.client_uid AND c.deleted_at IS NULL AND c.managed_agent = ? AND c.auth_enabled = ?", true, true).
		Joins("JOIN auth_grants AS g ON g.client_id = p.client_uid AND g.user_uid = a.created_by").
		Where("a.brand_id = ? AND a.deleted_at IS NULL", brand).
		Scopes(AssetRightsActiveSQL("a", day), AssetAgentDeliverySQL("a", true))
}
