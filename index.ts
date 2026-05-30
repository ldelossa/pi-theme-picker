/**
 * Theme Picker Extension
 *
 * Provides a /theme command to switch between installed Pi themes.
 *
 * Usage:
 *   /theme              Show theme selector
 *   /theme nord         Switch to nord theme directly
 *
 * Theme choice is persisted to Pi's global settings.json.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { DynamicBorder, getAgentDir } from "@earendil-works/pi-coding-agent";
import {
	Container,
	decodeKittyPrintable,
	fuzzyFilter,
	Key,
	matchesKey,
	type SelectItem,
	SelectList,
	Text,
} from "@earendil-works/pi-tui";

/**
 * Persist theme choice to global settings.json.
 */
function persistTheme(theme: string): void {
	const settingsPath = join(getAgentDir(), "settings.json");
	try {
		let settings: Record<string, unknown> = {};
		if (existsSync(settingsPath)) {
			const raw = readFileSync(settingsPath, "utf-8");
			const parsed = JSON.parse(raw);
			if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
				settings = parsed as Record<string, unknown>;
			}
		}
		settings.theme = theme;
		writeFileSync(settingsPath, `${JSON.stringify(settings, null, 2)}\n`, "utf-8");
	} catch {
		// Non-fatal: theme still applied for this session.
	}
}

function getThemeItems(themes: string[], currentTheme: string | undefined, query: string): SelectItem[] {
	return fuzzyFilter(themes, query, (themeName) => themeName).map((name) => ({
		value: name,
		label: name === currentTheme ? `${name} (active)` : name,
	}));
}

function getPrintableInput(data: string): string | undefined {
	const kittyPrintable = decodeKittyPrintable(data);
	if (kittyPrintable) return kittyPrintable;

	if (data.length === 1 && data >= " " && data !== "\x7f") return data;

	return undefined;
}

export default function themePicker(pi: ExtensionAPI) {
	let currentTheme: string | undefined;
	let allThemes: string[] = [];

	function refreshThemes(ctx: ExtensionContext): void {
		const seen = new Set<string>();
		allThemes = ctx.ui
			.getAllThemes()
			.map((theme) => theme.name)
			.filter((name) => {
				if (seen.has(name)) return false;
				seen.add(name);
				return true;
			})
			.sort((a, b) => a.localeCompare(b));

		currentTheme = ctx.ui.theme.name ?? currentTheme;
	}

	/**
	 * Apply a theme and persist it.
	 */
	function applyTheme(name: string, ctx: ExtensionContext): boolean {
		const result = ctx.ui.setTheme(name);
		if (!result.success) {
			ctx.ui.notify(`Theme "${name}": ${result.error ?? "failed to apply"}`, "error");
			return false;
		}
		currentTheme = ctx.ui.theme.name ?? name;
		persistTheme(currentTheme);
		return true;
	}

	/**
	 * Show theme selector.
	 */
	async function showThemeSelector(ctx: ExtensionContext): Promise<void> {
		refreshThemes(ctx);

		if (allThemes.length === 0) {
			ctx.ui.notify("No themes found.", "warning");
			return;
		}

		const result = await ctx.ui.custom<string | null>((tui, theme, _kb, done) => {
			const container = new Container();
			let query = "";
			let selectList: SelectList | undefined;

			const createSelectList = () => {
				const items = getThemeItems(allThemes, currentTheme, query);
				const list = new SelectList(items, Math.min(Math.max(items.length, 1), 12), {
					selectedPrefix: (text) => theme.fg("accent", text),
					selectedText: (text) => theme.fg("accent", text),
					scrollInfo: (text) => theme.fg("dim", text),
					noMatch: () => theme.fg("warning", "  No matching themes"),
				});

				list.onSelect = (item) => done(item.value);
				list.onCancel = () => done(null);

				return list;
			};

			const rebuild = () => {
				const queryText = query ? theme.fg("muted", ` search: ${query}`) : "";
				const helpText = query
					? "type to fuzzy search • backspace edit • ctrl+u clear • ↑↓ navigate • enter select • esc cancel"
					: "type to fuzzy search • ↑↓ navigate • enter select • esc cancel";

				container.clear();
				container.addChild(new DynamicBorder((str: string) => theme.fg("accent", str)));
				container.addChild(new Text(theme.fg("accent", theme.bold("Select Theme")) + queryText, 1, 0));

				selectList = createSelectList();
				container.addChild(selectList);

				container.addChild(new Text(theme.fg("dim", helpText), 1, 0));
				container.addChild(new DynamicBorder((str: string) => theme.fg("accent", str)));
				container.invalidate();
			};

			rebuild();

			return {
				render(width: number) {
					return container.render(width);
				},
				invalidate() {
					container.invalidate();
				},
				handleInput(data: string) {
					if (matchesKey(data, Key.ctrl("u"))) {
						if (query) {
							query = "";
							rebuild();
							tui.requestRender();
						}
						return;
					}

					if (matchesKey(data, Key.backspace)) {
						if (query) {
							query = query.slice(0, -1);
							rebuild();
							tui.requestRender();
						}
						return;
					}

					const printable = getPrintableInput(data);
					if (printable !== undefined) {
						query += printable;
						rebuild();
						tui.requestRender();
						return;
					}

					selectList?.handleInput(data);
					tui.requestRender();
				},
			};
		});

		if (!result) return;

		if (applyTheme(result, ctx)) {
			ctx.ui.notify(`Theme "${result}" applied`, "info");
		}
	}

	/**
	 * Get autocompletion suggestions for "/theme ..." args.
	 */
	function getThemeCompletions(prefix: string) {
		const filtered = fuzzyFilter(allThemes, prefix, (themeName) => themeName);
		if (filtered.length === 0) return null;
		return filtered.map((themeName) => ({ value: themeName, label: themeName }));
	}

	// Register /theme command.
	pi.registerCommand("theme", {
		description: "Switch to a different theme",
		getArgumentCompletions: getThemeCompletions,
		handler: async (args, ctx) => {
			refreshThemes(ctx);

			const name = args?.trim();
			if (name) {
				if (!allThemes.includes(name)) {
					const available = allThemes.join(", ") || "(none)";
					ctx.ui.notify(`Unknown theme "${name}". Available: ${available}`, "error");
					return;
				}
				if (applyTheme(name, ctx)) {
					ctx.ui.notify(`Theme "${name}" applied`, "info");
				}
				return;
			}

			await showThemeSelector(ctx);
		},
	});

	// Initialize on session start.
	pi.on("session_start", async (_event, ctx) => {
		refreshThemes(ctx);
	});
}
