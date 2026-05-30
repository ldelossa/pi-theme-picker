# pi-theme-picker

Pi extension that adds a `/theme` command for switching between installed Pi themes.

## Install

After this package is published:

```bash
pi install npm:pi-theme-picker
```

For local development before publishing:

```bash
pi install /home/louis/git/js/pi-theme-picker
# or test for one run:
pi -e /home/louis/git/js/pi-theme-picker
```

## Usage

```text
/theme              # open an interactive theme picker
/theme nord         # switch directly to a theme by name
```

The selected theme is applied immediately and persisted to Pi's global `settings.json`.

## Notes

- This package ships the picker extension only; it does not bundle theme JSON files.
- Themes are discovered through Pi's theme registry, including built-in, global, project-local, settings, CLI, and package-provided themes.
