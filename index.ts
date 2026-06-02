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

		const originalTheme = ctx.ui.theme.name ?? currentTheme;
		const originalThemeObject = originalTheme ? ctx.ui.getTheme(originalTheme) : undefined;

		const restoreOriginalTheme = () => {
			if (!originalTheme) return;

			const themeToRestore = originalThemeObject ?? ctx.ui.getTheme(originalTheme);
			if (themeToRestore) {
				currentTheme = themeToRestore.name ?? originalTheme;
				ctx.ui.setTheme(themeToRestore);
				return;
			}

			const result = ctx.ui.setTheme(originalTheme);
			if (result.success) {
				currentTheme = ctx.ui.theme.name ?? originalTheme;
			}
		};

		const result = await ctx.ui.custom<string | null>((tui, theme, _kb, done) => {
			const container = new Container();
			const previewCache = new Map<string, NonNullable<ReturnType<typeof ctx.ui.getTheme>>>();
			let query = "";
			let selectedValue: string | undefined = currentTheme;
			let previewedTheme = currentTheme;
			let selectList: SelectList | undefined;

			const getPreviewTheme = (name: string) => {
				const cached = previewCache.get(name);
				if (cached) return cached;

				const themeToPreview = ctx.ui.getTheme(name);
				if (themeToPreview) {
					previewCache.set(name, themeToPreview);
				}
				return themeToPreview;
			};

			const previewTheme = (name: string) => {
				if (name === previewedTheme) return;

				const themeToPreview = getPreviewTheme(name);
				if (!themeToPreview) {
					ctx.ui.notify(`Theme "${name}" failed to load for preview.`, "warning");
					return;
				}

				selectedValue = name;
				currentTheme = themeToPreview.name ?? name;
				previewedTheme = name;
				ctx.ui.setTheme(themeToPreview);
			};

			const selectPreferredTheme = (list: SelectList, items: SelectItem[]) => {
				const preferred = selectedValue ?? (query ? undefined : currentTheme);
				if (!preferred) return;

				const preferredIndex = items.findIndex((item) => item.value === preferred);
				if (preferredIndex >= 0) {
					list.setSelectedIndex(preferredIndex);
				}
			};

			const previewSelectedTheme = () => {
				const selectedItem = selectList?.getSelectedItem();
				if (selectedItem) {
					previewTheme(selectedItem.value);
				}
			};

			const createSelectList = () => {
				const items = getThemeItems(allThemes, currentTheme, query);
				const list = new SelectList(items, Math.min(Math.max(items.length, 1), 12), {
					selectedPrefix: (text) => theme.fg("accent", text),
					selectedText: (text) => theme.fg("accent", text),
					description: (text) => theme.fg("muted", text),
					scrollInfo: (text) => theme.fg("dim", text),
					noMatch: () => theme.fg("warning", "  No matching themes"),
				});

				selectPreferredTheme(list, items);
				list.onSelectionChange = (item) => previewTheme(item.value);
				list.onSelect = (item) => {
					selectedValue = item.value;
					done(item.value);
				};
				list.onCancel = () => done(null);

				return list;
			};

			const rebuild = (options: { previewSelected?: boolean } = {}) => {
				const queryText = query ? theme.fg("muted", ` search: ${query}`) : "";
				const previewText = currentTheme ? theme.fg("muted", ` preview: ${currentTheme}`) : "";
				const helpText = query
					? "live preview • type to fuzzy search • backspace edit • ctrl+u clear • ↑↓ preview • enter apply • esc cancel"
					: "live preview • type to fuzzy search • ↑↓ preview • enter apply • esc cancel";

				container.clear();
				container.addChild(new DynamicBorder((str: string) => theme.fg("accent", str)));
				container.addChild(
					new Text(theme.fg("accent", theme.bold("Select Theme")) + queryText + previewText, 1, 0),
				);

				selectList = createSelectList();
				container.addChild(selectList);

				container.addChild(new Text(theme.fg("dim", helpText), 1, 0));
				container.addChild(new DynamicBorder((str: string) => theme.fg("accent", str)));
				container.invalidate();

				if (options.previewSelected) {
					previewSelectedTheme();
				}
			};

			rebuild();

			return {
				render(width: number) {
					return container.render(width);
				},
				invalidate() {
					rebuild();
				},
				handleInput(data: string) {
					if (matchesKey(data, Key.ctrl("u"))) {
						if (query) {
							query = "";
							selectedValue = currentTheme;
							rebuild();
							tui.requestRender();
						}
						return;
					}

					if (matchesKey(data, Key.backspace)) {
						if (query) {
							query = query.slice(0, -1);
							selectedValue = query ? undefined : currentTheme;
							rebuild({ previewSelected: Boolean(query) });
							tui.requestRender();
						}
						return;
					}

					const printable = getPrintableInput(data);
					if (printable !== undefined) {
						query += printable;
						selectedValue = undefined;
						rebuild({ previewSelected: true });
						tui.requestRender();
						return;
					}

					selectList?.handleInput(data);
					tui.requestRender();
				},
			};
		});

		if (!result) {
			restoreOriginalTheme();
			return;
		}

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
