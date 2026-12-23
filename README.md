<div align="center">

<img src="./logo-2.png" alt="" width="96" />

# CoolDesk

### Everything for one project, one shortcut away.

A free, open-source **sidebar, dock and Spotlight** for Windows, macOS and Linux.<br />
Keep each project's links, apps, folders and notes together, and press <kbd>Alt</kbd> + <kbd>K</kbd> to find any of it.

[![Latest release](https://img.shields.io/github/v/release/abhayraghuwanshi/cooldesk-extension?style=flat-square&label=release&color=5b5bd6)](https://github.com/abhayraghuwanshi/cooldesk-extension/releases/latest)
[![GitHub stars](https://img.shields.io/github/stars/abhayraghuwanshi/cooldesk-extension?style=flat-square&color=d9628f)](https://github.com/abhayraghuwanshi/cooldesk-extension/stargazers)
[![License: Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-f0a35e?style=flat-square)](./LICENSE)

**[Install](#install)** &nbsp;·&nbsp; **[Website](https://cool-desk.com)** &nbsp;·&nbsp; **[Chrome extension](https://chromewebstore.google.com/detail/cooldesk/ioggffobciopdddacpclplkeodllhjko)** &nbsp;·&nbsp; **[Changelog](./docs/CHANGELOG.md)** &nbsp;·&nbsp; **[r/cooldesk](https://www.reddit.com/r/cooldesk/)**

<br />

<img src="./docs/screenshots/hero.jpg" alt="CoolDesk's sidebar, Spotlight and dock, all showing the same project: its GitHub links, design file, apps and folders" width="100%" />

</div>

## Why CoolDesk

The work for one project is spread over a browser, an editor, a terminal, a few folders and some notes.
CoolDesk puts it all in a **workspace**, and keeps that workspace within reach while you use the apps you already have.

- **It switches instead of reopening.** Pick a tab or window that's already open and CoolDesk jumps to it.
- **It stays on your computer.** No account, and your workspaces and notes are never uploaded.
- **It's free.** Apache 2.0, no subscription.

## What's inside

### Spotlight

Press <kbd>Alt</kbd> + <kbd>K</kbd> anywhere to search apps, open windows, browser tabs, history, bookmarks, workspaces and files together.

| Type | To |
| :--- | :--- |
| anything | search everything; a few letters in order are enough |
| `/a` &nbsp; `/u` &nbsp; `/f` | search only apps, tabs or files |
| `/` | see the commands |

You choose what it shows before you type, down to just the search field. The shortcut can be changed too.

### Sidebar

A panel on the edge of your screen with the current workspace and the tools around it.
Turn it on or off with <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>D</kbd> (<kbd>⌘</kbd> + <kbd>Shift</kbd> + <kbd>D</kbd> on Mac) while CoolDesk is focused.

<img src="./docs/screenshots/sidebar-tools.jpg" alt="Three sidebar tools: Files showing a project folder, Servers with two running dev servers and their ports, and Clipboard with a copied link, command and color" width="100%" />

| Tool | What it does |
| :--- | :--- |
| **Workspace** | Links, apps and folders for one project. Links are grouped by where they come from. |
| **Notes** | Notes and to-dos. |
| **Files** | Browse and preview files without leaving the sidebar. |
| **Servers** | See which dev servers are running and on which port, and save the commands that start them. |
| **Clipboard** | Find what you copied earlier. Off until you turn it on. |
| **Shell** | A terminal, right there. |

### Dock

The same workspace as a bar, with a mark under everything that's open. Use it with the sidebar or on its own.

<img src="./docs/screenshots/dock.jpg" alt="CoolDesk's dock showing a workspace's links and running apps" width="100%" />

### New tab

The Chrome extension turns each new tab into a dashboard, with widgets, favorites, pages grouped by site and a timeline of your day.

<img src="./docs/screenshots/new-tab.jpg" alt="The CoolDesk new tab with clock widgets, a timeline of the day, favorites and pages grouped by site" width="100%" />

### Works with AI agents

Claude Code and other MCP clients on your computer can connect to CoolDesk while it's running:

```bash
# Read only: open tabs, time spent, performance
claude mcp add --transport http cooldesk http://127.0.0.1:4545/mcp

# Or let the agent organize your workspaces too
claude mcp add --transport http cooldesk http://127.0.0.1:4545/mcp/edit
```

The [agent guide](./docs/AGENT_GUIDE.md) lists what an agent can do and what's off limits.

## Install

**Windows**

```powershell
winget install CoolDesk.CoolDesk
```

<a name="macos"></a>
**macOS** (Apple Silicon)

```bash
brew tap abhayraghuwanshi/cooldesk https://github.com/abhayraghuwanshi/cooldesk-extension
brew install --cask cooldesk
```

**Linux**, or to install by hand: download it from the [latest release](https://github.com/abhayraghuwanshi/cooldesk-extension/releases/latest).

**Chrome, Edge, Brave:** add the [CoolDesk extension](https://chromewebstore.google.com/detail/cooldesk/ioggffobciopdddacpclplkeodllhjko).
With the desktop app installed too, Spotlight can find your browser tabs and jump to them.

<details>
<summary><b>macOS says CoolDesk "can't be verified"</b></summary>

<br />

CoolDesk isn't notarized by Apple yet. Open **System Settings → Privacy & Security**, scroll down and click
**Open Anyway**. You only need to do this once. Or run:

```bash
xattr -dr com.apple.quarantine /Applications/CoolDesk.app
```

</details>

## Privacy

- **Your data stays local.** Workspaces, notes and history are kept on your device.
- **Sensitive things are opt-in.** Clipboard history and the password vault are off until you turn them on. Clipboard history skips what password managers mark as private, and the vault is encrypted with your master password.
- **One anonymous usage ping.** The desktop app sends a random install ID, your OS, language and app version, and usage counts such as how often you opened Spotlight. It never includes your searches, links or files. Turn it off under **Settings → General → Anonymous Usage Stats**.
- **Search suggestions use your search engine.** They're on by default, and send what you type in Spotlight to the engine you chose. Turn them off under **Settings → General → Search suggestions**.
- **Site icons come from the web.** To show an icon, CoolDesk asks Google's or DuckDuckGo's icon service for that site's domain.

More in the [privacy notes](./docs/privacy.md) and the [reason for each Chrome permission](./docs/permissions.md).

## Build it yourself

You need [Node.js](https://nodejs.org/), [Rust](https://rustup.rs/) (stable) and the
[Tauri prerequisites](https://tauri.app/start/prerequisites/) for your system.

```bash
git clone https://github.com/abhayraghuwanshi/cooldesk-extension.git
cd cooldesk-extension
npm install
npm run dev:tauri     # run the desktop app
npm run build:tauri   # build an installer
```

For the extension, run `npm run build`, open `chrome://extensions`, turn on **Developer mode**, click
**Load unpacked** and choose the project folder.

<details>
<summary><b>How it fits together</b></summary>

<br />

The desktop app (Tauri: Rust and React) and the Chrome extension (Manifest V3) talk over a local server on port `4545`.

```mermaid
flowchart LR
  ext["Chrome extension<br/>new tab, tabs, history"] <-->|"HTTP + WebSocket"| srv["Local server<br/>127.0.0.1:4545"]
  ui["Sidebar, dock, Spotlight<br/>React"] <--> srv
  agent["AI agents<br/>MCP"] --> srv
  ui <-->|"Tauri commands"| rust["Rust<br/>apps, windows, files"]
  srv --- rust
```

| Path | What's there |
| :--- | :--- |
| `src/features/spotlight/` | Spotlight |
| `src/features/dock/` | Dock, and the state of the sidebar and dock windows |
| `src/modules/workspace/` | Workspaces |
| `src/modules/shell/` | The sidebar and Settings windows |
| `src/features/file-manager/` | Files |
| `src/background/`, `src/content-scripts/` | The extension's service worker and page scripts |
| `src/db/` | Local storage |
| `src-tauri/src/sidecar/` | The local server and MCP |
| `src-tauri/src/system/`, `focus/` | Finding and focusing windows on each OS |

</details>

## Contributing

Ideas and bug reports are welcome in [issues](https://github.com/abhayraghuwanshi/cooldesk-extension/issues) or on
[r/cooldesk](https://www.reddit.com/r/cooldesk/). For a larger change, open an issue first so we can talk it through,
and run `npm run lint` before you send a pull request.

**Speak another language?** CoolDesk comes in 14, and Spotlight and the file manager still need translating.
The text is in [`src/shared/i18n/`](./src/shared/i18n/). Anything missing falls back to English, so partial translations are fine.

<div align="center">
<br />

If CoolDesk saves you time, [a star](https://github.com/abhayraghuwanshi/cooldesk-extension/stargazers) helps other people find it.

<sub>[Apache License 2.0](./LICENSE)</sub>

</div>
