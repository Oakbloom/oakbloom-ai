# Working on Oakbloom

## Rules the code follows

- **Make the model's job easier, never harder.** Oakbloom is tuned for small models. Every token of fixed text
  (instructions, tool descriptions) takes time and room from the chat. `node test-setup/t47_budget_unit.js` measures it;
  the budgets in `test-setup/t47_budgets.json` may only go down, or up with a reason.
- It must work with many models: default settings, no rules for one named model.
- The Core listens on 127.0.0.1 only, with a per-launch key and a Host header check.
- A new download or folder must also be offered by both uninstallers.
- Start the Core and click through a change before calling it done; look at every UI change in light and dark.

## Code layout

- `app/`: what ships as `oakbloom-<version>.zip`.
  - `start.ps1`, `stop.ps1`, `uninstall.ps1` and the `.cmd` files that run them (Windows); `linux/start.sh`, `stop.sh`,
    `uninstall.sh` and the GNOME window (`window.js`, `pane.js`). Oakbloom lives in `%LOCALAPPDATA%\Oakbloom2` on Windows
    and `~/.local/share/oakbloom` on Linux: app, node, data, logs and the programs it downloads.
  - **A new download or folder must also be offered by both uninstallers.** `test-setup/uninstall_unit.js` checks the models.
  - `core/window.ps1`: Oakbloom's own window on Windows 11; `core/taskbar.ps1`: its icon, name and pin command on the taskbar.
  - `core/core.js`: the Core (plain Node, `node:sqlite`, port 3090, no packages): HTTP routes, answering, jobs, start and stop.
    `VERSION` is at the top.
  - `core/lib/`: one file per subject, each explained in its first lines. Start with `agent.js` (instructions and tool loop),
    `engine.js` (llama.cpp in router mode, port 9932; voice 9934), `arcangel.js` (a second engine for Qwen 4 on Linux with an Intel Arc card, port 9935, chosen in Setup; it wraps `fetch`, so nothing else knows about it), `setup.js` (hardware, models, settings), `store.js`
    (chats), `tools.js` (web), `workspace.js` / `podman.js` / `lightws.js` (the workspaces), `mcp.js` (connectors), `toolbox.js` (the tools Setup offers) and `ownprograms.js` (where the user's own programs are, for "Connect your programs"),
    `pictures.js` and `longclip.js` (pictures and video), `listen.js` and `speech.js`, `music.js` (songs; its program is built by `.github/workflows/music-program.yml`), `browser.js` (browser pane), `computer.js` and `readonly.js` ("This computer": commands on the real computer, asked first; which commands only look), `programs.js` (a program the user names that is not installed: looked up in dnf, Flathub or winget, and offered), `computerwin.js` and `readonlywin.js` (the same for Windows: PowerShell, administrator rights, the registry), `searchfiles.js` (searching a folder there), `office.js`, `pdf.js`, `pptx.js` and `markdown.js` (making Word, Excel, PDF and PowerPoint files), `parts3d.js` and `partview.js` (meshes; the 3D viewer), `pages.js` (what a page made in a chat saves, and its earlier versions) and `library.js` (the list of everything made).
  - `core/terminal.js`: the `oakbloom` command (`start.sh` and `start.ps1` write it); it runs the commands itself in the terminal, so `sudo` asks there.
    A `terminal-only` file in Oakbloom's folder (2.175, `install.sh --terminal`) means: no window, no app-grid entry, no workspaces.
  - `core/cad/`: scan to CAD in Python (CadQuery), run by the Core. `core/ui/`: the window (plain JavaScript and CSS;
    `windows.css` and `gnome.css` give each system its own look: corners, edges, shadows and buttons have names at the top of
    `style.css`, and each look gives them its values. New parts use the names; `t227_looks_unit.js` fails otherwise). `core/vendor/pdfjs`: Mozilla pdf.js.
- `install/`: the one-line installs. `installer/`: the Windows setup program (Inno Setup).
- `logo/`: `final.py` makes icon.png and oakbloom.ico.
- `.github/workflows/`: `tests.yml` on every pull request, `release.yml` and `windows-installer.yml` when a new `VERSION` is merged.

## How it is tested (folder `test-setup`)

- `*_unit.js` need only Node: `node test-setup/<name>_unit.js`. `tests.yml` runs them all on every pull request.
- `*_ui.js` click through the real Core with a fake engine (Playwright). Most start everything themselves, for example
  `SHOTS=/tmp/shots node test-setup/t122_click_ui.js` (everyday use and every Setup tab, in light and dark). Older ones say in
  their first lines what must be running.
- By hand:

```bash
python3 test-setup/fake_llama.py &            # fake engine on 127.0.0.1:9931
OAK_ENGINE_URL=http://127.0.0.1:9931 OAK_DATA=/tmp/oak/data OAK_TOKEN=$(printf 'a%.0s' {1..64}) OAK_IDLE_MS=99999999 \
  node -r ./test-setup/mock.js app/core/core.js      # then open http://127.0.0.1:3090/#k=aaaa… (64 a's)
```

- `mock.js` fakes DuckDuckGo and a web page. The other `*_mock.js` files fake a Windows PC (hardware, engine install, CUDA).
- PowerShell scripts cannot run in a Linux sandbox. `test-setup/uninstall_windows_test.ps1` tries the Windows
  uninstaller and stop script on a Windows computer, on a made-up Oakbloom in a temporary folder.
