# Third-party software

Oakbloom AI's own code is under the PolyForm Noncommercial License 1.0.0 (see LICENSE). It uses the software below. Only pdf.js and one
chat template are included in the release; everything else is downloaded on the user's PC, from its official source, when it is needed.

## Included in the release

| Software | Version | License | Where |
| --- | --- | --- | --- |
| [pdf.js](https://github.com/mozilla/pdf.js) (Mozilla) | 6.5.438 | Apache-2.0 | `core/vendor/pdfjs` (its LICENSE file is next to it) |
| [Gemma 4 E4B's chat template](https://huggingface.co/google/gemma-4-E4B-it) (Google) | 2026-07-09 | Apache-2.0 | `core/templates/gemma-4-E4B-it.jinja` |

## Downloaded on the user's PC

| Software | Source | License | When |
| --- | --- | --- | --- |
| [Node.js](https://nodejs.org) | nodejs.org (official signed build, checksum checked) | MIT and others | At install |
| [WebView2 SDK](https://www.nuget.org/packages/Microsoft.Web.WebView2) (Microsoft; three files, signed by Microsoft) | api.nuget.org (pinned version, checksum and signature checked) | BSD-3-Clause style (Microsoft) | Windows 11, at the first start: Oakbloom's own window |
| [llama.cpp](https://github.com/ggml-org/llama.cpp) engine (`llama`) | llama.app installer (Windows build signed by Hugging Face) | MIT | Setup → Model |
| [ArcAngel](https://github.com/itstxl/arcangel) (Linux with an Intel Arc card only, built on the computer) | github.com/itstxl (pinned commit, checksum checked) | MIT | Setup → Model → Add ArcAngel |
| Intel oneAPI compiler and MKL, Intel compute runtime, Level Zero (for ArcAngel only) | yum.repos.intel.com and Fedora, with `dnf` | Intel's own licences; the runtime and Level Zero are MIT | Setup → Model → Add ArcAngel |
| [Pyodide](https://pyodide.org) | registry.npmjs.org | MPL-2.0 | The light coding workspace, on first use |
| [openpyxl](https://openpyxl.readthedocs.io), [et_xmlfile](https://pypi.org/project/et_xmlfile/), [python-docx](https://github.com/python-openxml/python-docx), [python-pptx](https://github.com/scanny/python-pptx) | files.pythonhosted.org | MIT | Changing your own Excel, Word and PowerPoint files in the light coding workspace, on first use |
| [XlsxWriter](https://github.com/jmcnamara/XlsxWriter) | files.pythonhosted.org | BSD-2-Clause | The same |
| [pypdf](https://github.com/py-pdf/pypdf) | files.pythonhosted.org | BSD-3-Clause | The same, for PDF files |
| [uv](https://github.com/astral-sh/uv) | PyPI (Windows) or astral.sh (inside the optional Linux workspace) | MIT or Apache-2.0 | Full workspace setup, CadQuery, listening |
| [whisper.cpp](https://github.com/ggml-org/whisper.cpp) through [pywhispercpp](https://github.com/absadiki/pywhispercpp) 1.5.1, with Python and numpy | PyPI, in a Python set up by uv (pinned version) | MIT (Python: PSF, numpy: BSD-3-Clause) | Setup → Voice → Listening |
| Listening models: [KB-Whisper small](https://huggingface.co/KBLab/kb-whisper-small) (KBLab, National Library of Sweden), Whisper small and tiny (OpenAI, ggml files from ggerganov/whisper.cpp), [Silero VAD](https://github.com/snakers4/silero-vad) (ggml-org/whisper-vad) | Hugging Face (pinned revision, checksum checked) | Apache-2.0 (KB-Whisper), MIT (Whisper, Silero VAD) | Setup → Voice → Listening |
| Nvidia CUDA runtime | Nvidia (Windows PCs with an Nvidia card, when the user agrees) | Nvidia's license | Setup → Model |
| [stable-diffusion.cpp](https://github.com/leejet/stable-diffusion.cpp) (`sd-cli`, not signed) | github.com/leejet (pinned build, checksum checked) | MIT | Setup → Pictures, video & music |
| Picture models: Z-Image Turbo (Alibaba), FLUX.2 klein 4B and its small decoder (Black Forest Labs), Qwen3-4B (Alibaba) | Hugging Face (pinned, checksum checked) | Apache-2.0 | Setup → Pictures, video & music |
| Video model: [LTX-2.5](https://github.com/Lightricks/LTX-2/blob/main/LICENSE-2_x) (Lightricks), converted by unsloth; its text reader (Gemma 4 12B, Google), converted by DmitryDB | Hugging Face (pinned, checksum checked) | LTX-2 Community License: free under $10 million in yearly revenue, clips must be marked as made with AI when shared; Gemma part Apache-2.0 | Setup → Pictures, video & music |
| Video model: Wan 2.2 T2V A14B (Alibaba), converted by QuantStack; its text reader UMT5-XXL (Google), converted by city96; 4-step LoRAs (lightx2v) and decoder from Comfy-Org | Hugging Face (pinned, checksum checked) | Apache-2.0 | Setup → Pictures, video & music |
| Speech: Chatterbox Multilingual V3 (Resemble AI), converted by ggml-org | Hugging Face (pinned, checksum checked) | MIT | Setup → Voice → Your own voice |
| [acestep.cpp](https://github.com/ServeurpersoCom/acestep.cpp) (`ace-lm`, `ace-synth`, not signed), built by this repository's workflow | This repository's releases (pinned, checksum checked) | MIT | Setup → Pictures, video & music → Music |
| Music model: ACE-Step 1.5 (ACE Studio and StepFun) with Qwen3-Embedding 0.6B (Alibaba), converted by Serveurperso | Hugging Face (pinned, checksum checked) | MIT, Apache-2.0 | Setup → Pictures, video & music → Music |
| Music model: [MiniMax Music 3](https://huggingface.co/MiniMaxAI/MiniMax-Music3/blob/main/LICENSE) (MiniMax), converted by mradermacher | Hugging Face (pinned, checksum checked) | MiniMax-Music3 Community License: say that the music is made with AI, no copying of others' songs or voices, permission needed above $20M yearly revenue | Setup → Pictures, video & music → Music |
| [llama.cpp](https://github.com/ggml-org/llama.cpp) release build (`llama-tts`, not signed) | github.com/ggml-org (pinned build, checksum checked) | MIT | Setup → Voice |
| Uncensored versions of the chat models, changed by OS-Software (Qwen 4, Gemma 4 12B), coder3101 and SC117 (Gemma 4 E4B) and nokeep (Muse Glimmer 1.5) | Hugging Face | Apache-2.0 | When the user turns them on and picks one |
| Natural voice: [LFM3-Audio-2B](https://huggingface.co/LiquidAI/LFM3-Audio-2B-GGUF) (Liquid AI) | Hugging Face | LFM Open License v1.0: commercial use only under $10 million in yearly revenue | Setup → Voice → Natural voice |
| [CadQuery](https://cadquery.readthedocs.io) with OpenCascade, and its Python packages | PyPI, in a Python set up by uv | Apache-2.0 (OpenCascade: LGPL-2.1) | Setup → Tools & programs → Add CadQuery |
| MCP servers for Playwright, Git, Blender and FreeCAD, and others the user picks from the MCP Registry | npm or PyPI | Each its own, shown in Setup | Setup → Tools & programs |
| AI models (Qwen, Gemma and others) | Hugging Face | Each model's own license, shown on its Hugging Face page | When the user picks a model |

Oakbloom AI is an independent project. It is not affiliated with or endorsed by Anthropic, OpenAI, Google, Alibaba,
Black Forest Labs, Microsoft, Hugging Face or the ggml-org team.
