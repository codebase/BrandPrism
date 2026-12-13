# BrandPrism Feature Roadmap

[Library and AI](library.md) · [Brand and workflow](workflows.md) · [Platform and integrations](platform.md) · [Run the searchable roadmap](../../website/README.md)

The 38 areas below capture the product scope, including long-term ideas. **Checked** means the linked source or test demonstrates that specific behavior in the developer preview. **Open** means proposed or awaiting verification. Some open capabilities may already exist in PhotoPrism. The checklist tracks evidence for BrandPrism, so its totals do not measure release progress.

## Delivery Sequence

| Stage | What we want a team to be able to do | Evidence to collect |
| --- | --- | --- |
| 1. Library | Find an indexed file and follow it to its DAM record, original and revisions. | Import the same file twice, restore an earlier version and verify the original hash. |
| 2. Discovery | Combine tags, OCR, visual similarity and text search. | Use a labeled sample collection to check relevance and access boundaries. |
| 3. Brands | Find the current logo and guidelines for a specific brand. | Compare the library and brand kit with two brands and separate user groups. |
| 4. Review | Approve a version for a partner with time-limited rights. | Check draft visibility, rejection, reapproval, revocation and expiry. |
| 5. Creation | Produce a variation without changing the approved original. | Reopen the result and trace its parent, provider, model, prompt and reviewer. |
| 6. Brand intelligence | Ask about a brand rule and review a suggested correction. | Verify citations and require confirmation for changes. |
| 7. Distribution | Publish approved versions to channels, integrations and authorized agents. | Replace or withdraw an asset and check every delivery path. |
| 8. Operations | Measure reuse, storage, AI costs and workflow delays. | Reconcile reports against a known set of events and exercise backup recovery. |

These stages are planning priorities. Every stage needs access checks, data protection and a recovery path. Indexed files can now seed [managed versions](setup.md#versions-and-storage). Brand-level authorization and production recovery still need work. Use isolated sample data for now.

## All Feature Areas

### Library, AI and Metadata

- [1. Digital Asset Library](library.md#1-digital-asset-library)
- [2. Supported Asset Types](library.md#2-supported-asset-types)
- [3. Upload & Import](library.md#3-upload--import)
- [4. AI-Powered Search](library.md#4-ai-powered-search)
- [5. AI Automatic Tagging & Metadata](library.md#5-ai-automatic-tagging--metadata)
- [6. AI Creative Studio](library.md#6-ai-creative-studio)
- [7. AI Brand Intelligence](library.md#7-ai-brand-intelligence)
- [8. AI Assistant](library.md#8-ai-assistant)
- [9. AI Library Maintenance](library.md#9-ai-library-maintenance)
- [10. Metadata Management](library.md#10-metadata-management)
- [11. Version Control](library.md#11-version-control)
- [12. AI Provenance & Content Authenticity](library.md#12-ai-provenance--content-authenticity)

### Brand, Collaboration and Distribution

- [13. Multi-Brand Management](workflows.md#13-multi-brand-management)
- [14. Brand Guidelines](workflows.md#14-brand-guidelines)
- [15. Public & Private Brand Portals](workflows.md#15-public--private-brand-portals)
- [16. User & Permission Management](workflows.md#16-user--permission-management)
- [17. Approval Workflows](workflows.md#17-approval-workflows)
- [18. Creative Proofing](workflows.md#18-creative-proofing)
- [19. Project & Campaign Management](workflows.md#19-project--campaign-management)
- [20. Notifications & Activity](workflows.md#20-notifications--activity)
- [21. Smart Downloads & Renditions](workflows.md#21-smart-downloads--renditions)
- [22. Sharing & Distribution](workflows.md#22-sharing--distribution)
- [23. Dynamic Asset Delivery & CDN](workflows.md#23-dynamic-asset-delivery--cdn)
- [24. Digital Rights Management](workflows.md#24-digital-rights-management)

### Media, Integrations and Platform

- [25. Video Management](platform.md#25-video-management)
- [26. Audio Management](platform.md#26-audio-management)
- [27. Dynamic Templates & Creative Editor](platform.md#27-dynamic-templates--creative-editor)
- [28. Product Information & E-Commerce](platform.md#28-product-information--e-commerce)
- [29. Localization & Translation](platform.md#29-localization--translation)
- [30. Workflow Automation](platform.md#30-workflow-automation)
- [31. Integrations](platform.md#31-integrations)
- [32. Developer Platform & MCP](platform.md#32-developer-platform--mcp)
- [33. Analytics & Reporting](platform.md#33-analytics--reporting)
- [34. Security & Compliance](platform.md#34-security--compliance)
- [35. Storage & Infrastructure](platform.md#35-storage--infrastructure)
- [36. Mobile & Desktop](platform.md#36-mobile--desktop)
- [37. User Experience & Customization](platform.md#37-user-experience--customization)
- [38. Advanced AI Features](platform.md#38-advanced-ai-features)

## Updating the Checklist

Keep section numbers stable. Use one task per observable outcome. A proposal for a new provider is independent of support for any other provider. Link a test or example from the checked line when a capability is verified, then rebuild the website with `node website/build.mjs`. The build checks the numbering and local evidence links. Only checked lines appear under **Verified** in the website filter.
