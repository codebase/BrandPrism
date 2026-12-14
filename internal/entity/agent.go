package entity

import (
	"errors"
	"time"

	"gorm.io/gorm"

	"github.com/photoprism/photoprism/pkg/rnd"
)

// AgentPolicy binds one public OAuth app to one saved brand. Keep retired
// records so a disabled client never falls back to legacy catalog access.
type AgentPolicy struct {
	ClientUID string    `gorm:"column:client_uid;type:bytes;size:42;primaryKey;autoIncrement:false" json:"clientUID"`
	BrandUID  string    `gorm:"column:brand_uid;type:bytes;size:42;index" json:"brandUID"`
	Assets    bool      `json:"assets"`
	Briefs    bool      `gorm:"default:false" json:"briefs"`
	Download  bool      `json:"download"`
	Submit    bool      `json:"submit"`
	Version   bool      `json:"version"`
	Disabled  bool      `json:"disabled"`
	CreatedAt time.Time `json:"createdAt"`
}

func (AgentPolicy) TableName() string { return "agent_policies" }

// AgentActivity stores event identifiers only. File contents, credentials,
// prompts and OAuth request parameters must never enter this table.
type AgentActivity struct {
	ID         uint64    `gorm:"primaryKey" json:"-"`
	ClientUID  string    `gorm:"column:client_uid;type:bytes;size:42;index" json:"clientUID"`
	Action     string    `gorm:"size:64" json:"action"`
	AssetUID   string    `gorm:"column:asset_uid;type:bytes;size:42" json:"assetUID,omitempty"`
	VersionUID string    `gorm:"column:version_uid;type:bytes;size:42;index" json:"versionUID,omitempty"`
	Outcome    string    `gorm:"size:24" json:"outcome"`
	CreatedAt  time.Time `json:"createdAt"`
}

func (AgentActivity) TableName() string { return "agent_activities" }

// FindAgentPolicy returns (nil,nil) only for a client without a managed
// policy. Errors must fail closed. A missing brand suspends its agents.
func FindAgentPolicy(clientUID string) (*AgentPolicy, error) {
	if !rnd.IsUID(clientUID, ClientUID) {
		// Client metadata URLs are never managed by Settings → Agents.
		return nil, nil
	}
	var p AgentPolicy
	if err := Db().Where("client_uid = ?", clientUID).First(&p).Error; errors.Is(err, gorm.ErrRecordNotFound) {
		// Only a known, active legacy registration can operate without a policy.
		// The marker is independent of the policy table and immutable after creation.
		var client Client
		if err := Db().Select("managed_agent", "auth_enabled").Where("client_uid = ?", clientUID).Take(&client).Error; err != nil {
			return nil, err
		}
		if client.ManagedAgent || !client.AuthEnabled {
			return &AgentPolicy{ClientUID: clientUID, Disabled: true}, nil
		}
		return nil, nil
	} else if err != nil {
		return nil, err
	}
	if !p.Disabled {
		var count int64
		if err := Db().Model(&Brand{}).Where("brand_uid = ?", p.BrandUID).Count(&count).Error; err != nil {
			return nil, err
		}
		p.Disabled = count != 1 || !rnd.IsUID(p.BrandUID, BrandUID)
	}
	return &p, nil
}

// RecordAgentActivity records the outcome of a managed agent action.
func RecordAgentActivity(clientUID, action, assetUID, outcome string) error {
	if !rnd.IsUID(clientUID, ClientUID) || action == "" || len(action) > 64 || outcome == "" || len(outcome) > 24 {
		return errors.New("invalid agent activity")
	}
	if !rnd.IsUID(assetUID, AssetUID) {
		assetUID = ""
	}
	return Db().Create(&AgentActivity{ClientUID: clientUID, Action: action, AssetUID: assetUID, Outcome: outcome}).Error
}

// SaveAgentRegistration creates a client and its policy atomically. Permission
// changes rotate the client ID so an old authorization code or refresh token
// cannot acquire additional access. Passing only retire disables the agent.
func SaveAgentRegistration(client *Client, policy *AgentPolicy, retire string) error {
	if client == nil && retire == "" || (client == nil) != (policy == nil) {
		return errors.New("incomplete agent registration")
	}
	if client != nil {
		if err := client.Validate(); err != nil {
			return err
		}
		if !client.IsApp() || !rnd.IsUID(policy.BrandUID, BrandUID) ||
			!policy.Assets && (policy.Briefs || policy.Download || policy.Submit) || policy.Version && !policy.Submit {
			return errors.New("invalid agent permissions")
		}
	}
	err := Db().Transaction(func(tx *gorm.DB) error {
		if retire != "" {
			result := tx.Model(&AgentPolicy{}).Where("client_uid = ? AND disabled = ?", retire, false).Update("disabled", true)
			if result.Error != nil {
				return result.Error
			}
			if result.RowsAffected != 1 {
				return ErrClientNotFound
			}
			if err := tx.Model(&Client{}).Where("client_uid = ?", retire).Update("auth_enabled", false).Error; err != nil {
				return err
			}
			if err := tx.Create(&AgentActivity{ClientUID: retire, Action: "disable", Outcome: "allowed"}).Error; err != nil {
				return err
			}
		}
		if client == nil {
			return nil
		}
		var count int64
		if err := tx.Model(&Brand{}).Where("brand_uid = ?", policy.BrandUID).Count(&count).Error; err != nil {
			return err
		}
		if count != 1 {
			return gorm.ErrRecordNotFound
		}
		client.ManagedAgent = true
		if err := tx.Create(client).Error; err != nil {
			return err
		}
		policy.ClientUID = client.ClientUID
		if err := tx.Create(policy).Error; err != nil {
			return err
		}
		return tx.Create(&AgentActivity{ClientUID: client.ClientUID, Action: "register", Outcome: "allowed"}).Error
	})
	if err != nil {
		return err
	}
	if client != nil {
		flushClientCache(client.ClientUID)
	}
	if retire != "" {
		flushClientCache(retire)
		// Closing active sessions uses the same deletion callbacks as the
		// Connected Apps page. The policy and client are already disabled.
		grants, err := FindClientGrants(retire)
		if err != nil {
			return err
		}
		if DeleteGrants(grants) != len(grants) {
			return errors.New("agent disabled but grant cleanup failed")
		}
	}
	return nil
}
