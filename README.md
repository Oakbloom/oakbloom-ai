# Oakbloom AI

An app that makes it easy to run open AI models locally, working like Claude. For Windows, with a preview for Linux (Fedora GNOME).
A spare-time project, made in the open.

It runs on your own computer: chat, web search, documents, a coding workspace, pictures, video, speech, music, and 3D scans to CAD.
The AI models run on your computer, so your chats stay there; web search and web pages do use the internet. The [app's README](app/README.md) describes everything it does.

## Install

**Windows** (in PowerShell):

```powershell
irm https://raw.githubusercontent.com/oakbloom/oakbloom-ai/main/install/install.ps1 | iex
```

**Linux** (Fedora GNOME, preview):

```sh
curl -fsSL https://raw.githubusercontent.com/oakbloom/oakbloom-ai/main/install/install.sh | sh
```

Or take `OakbloomSetup-<version>.exe` or the zip from [Releases](https://github.com/oakbloom/oakbloom-ai/releases). The setup program is not
signed, so Windows may warn about it, and Smart App Control blocks it where that is on; the PowerShell line works there.

## Layout

- `app/`: what ships as `oakbloom-<version>.zip`. `VERSION` is at the top of `app/core/core.js`.
- `test-setup/`: the tests. `logo/`: the logo and icon. `install/` and `installer/`: the one-line installs and the Windows setup program.
- [DEVELOPMENT.md](DEVELOPMENT.md): how the code is laid out and tested.

When a new `VERSION` reaches `main`, GitHub makes the release by itself: the tag, the zip and the Windows setup program.

## Licence

Oakbloom AI is free, and its code is public, under the [PolyForm Noncommercial License 1.0.0](LICENSE).
You may use, read, change and share it for any noncommercial purpose: personal use, study, hobby projects,
schools, charities, public research and government. Selling it, building a product on it or using it in a
business needs written permission first; ask in an [issue](https://github.com/oakbloom/oakbloom-ai/issues).

Third-party software Oakbloom uses keeps its own licence,
see [THIRD-PARTY.md](THIRD-PARTY.md).

If Oakbloom is useful to you, you can [support it on Ko-fi ☕](https://ko-fi.com/oakbloom). It stays free either way.
