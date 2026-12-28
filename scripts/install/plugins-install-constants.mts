// The named values of the plugin layer's install (install/plugins-install.mts).
import { BRAND } from './brand.mts';

export const OFFICIAL_MARKETPLACE = 'anthropics/claude-plugins-official';
export const STACK_MARKETPLACE = BRAND.catalog;

// The plugins every install carries beside the core from ANOTHER marketplace - required, never a pick
// (R27). None since 2.2.0: claude-hud is an optional pick, recommended (meta/recommendations.json
// always.plugins), the user's ruling of 2026-10-06 - only the core is required.
// Never a `dependencies` entry of the core either: `claude plugin update` over an older core installs none a
// release adds, and a plugin missing one is disabled at load, its commands with it (measured on 2.1.280).
export const CORE_DEP_PLUGINS: string[] = [];
export const HUD_SPEC = 'claude-hud@claude-hud';
