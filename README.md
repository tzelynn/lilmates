# LilMate

A VS Code extension that puts a cute animated cat companion in your sidebar. It reacts to your typing with a bouncy ping-pong animation, and you can unlock new cats and accessories through a gacha system powered by your keystrokes.

![Necko in a cowboy hat, bouncing behind a tiny keyboard in the VS Code sidebar while code is being typed](docs/images/demo.gif)

| Unlock a surprise | Browse your collection | Dress up your mate |
|:---:|:---:|:---:|
| <img src="docs/images/reward.png" width="260" alt="Confetti and a toast announcing a new mate, Necko"> | <img src="docs/images/collection.png" width="260" alt="Collection drawer with two unlocked cats and one locked silhouette"> | <img src="docs/images/accessories.png" width="260" alt="Bobby wearing a party hat picked from the closet"> |
| Every 100 meows drops a new cat or accessory | Locked mates show as silhouettes | Pick an accessory from the closet |

## Features

- **Typing animation** -- Your cat animates through a 3-frame ping-pong loop (1 -> 2 -> 3 -> 2 -> 1) every time you type. Returns to a resting pose after 3 seconds of inactivity.
- **Gacha system** -- Spend "meows" (earned by typing) to randomly unlock new cats and accessories. Each pull costs 100 meows and guarantees a new item you haven't unlocked yet.
- **Accessories** -- Equip accessories on your cats. Accessories overlay on top of the cat animation across all frames.
- **Keyboard deck** -- Your cat sits behind a tiny keyboard. Keys press as you type and light up as you get closer to the next unlock.
- **Collection drawer** -- Click the cat button to switch cats and try on accessories while your cat stays in view. Locked items show as silhouettes.

## Getting started

### Prerequisites

- Node.js
- VS Code 1.85+

### Install dependencies

```
npm install
```

### Build

```
npm run build
```

### Development

```
npm run watch
```

Press `F5` in VS Code to launch an Extension Development Host with the extension loaded.

### Lint

```
npm run lint
```

## Installing in VS Code

### First install

```
npm install
npm run install-local
```

This builds the extension, packages it as `lilmate-<version>.vsix`, and installs it using the `code` command. Then run **Developer: Reload Window** from the command palette and open the Explorer sidebar: LilMate is the **Your Coding Mate** section below your files. You can drag its header to the activity bar if you would rather give it its own icon.

To only create the `.vsix` without installing it, run `npm run package`.

### Re-installing a new version

Commit your changes first (`npm version` needs a clean git tree), then:

```
npm version patch
npm run install-local
```

`npm version patch` bumps the version (e.g. 0.0.1 -> 0.0.2) and creates a git commit and tag. Run **Developer: Reload Window** afterwards to load the new version.

Keep `publisher` and `name` in `package.json` unchanged. VS Code stores your meows and unlocks under `<publisher>.<name>`, so changing either one starts you from zero.

## Adding new cats

### Obtaining the SVGs from PNGs

1. Save each animal and hat frame separate (3 each, 6 in total for a single gif)
2. Upload png to https://tosvg.com/
3. Resize to 512 x 512 and export as .svg file


Place a new folder under `assets/mates/<cat-name>/` with:

| File | Purpose |
|------|---------|
| `1.SVG` | Frame 1 |
| `2.SVG` | Frame 2 |
| `3.SVG` | Frame 3 |
| `asc/<asc_name>/1.SVG` | Optional accessory overlay |
| `asc/<asc_name>/2.SVG` | Optional accessory overlay |
| `asc/<asc_name>/3.SVG` | Optional accessory overlay |

The extension auto-discovers all cat folders at startup. The folder name becomes the cat's ID and display name (capitalized).

## Project structure

```
src/
  extension.ts        -- Entry point; tracks text changes, wires up components
  catViewProvider.ts   -- Webview sidebar provider
  stateManager.ts      -- Persists unlock state and type count via VS Code globalState
  gachaSystem.ts       -- Gacha pull logic and available item pool
  assetDiscovery.ts    -- Scans assets/mates/ for cats and accessories at startup
  types.ts             -- Shared TypeScript types and message interfaces
media/
  webview.js           -- Webview frontend (animation, controls, collection UI)
  webview.css          -- Webview styles (uses VS Code theme variables)
assets/
  icon.svg             -- Activity bar icon
  mates/               -- Cat sprite folders
```
