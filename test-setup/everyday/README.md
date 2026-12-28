# Everyday jobs

About 40 things a person asks for on an ordinary day, done by the real app with a real model: in the window's kind of chat, with "This computer" on, and with
the `oakbloom` command in a real terminal. Run them before a release that changes how Oakbloom answers or works.

- `jobs.py`: the jobs. Each has a few facts that must hold (a file, a number, the language) and a line that says what a right answer is.
- `files.js`: writes the made-up files the jobs work on.
- `run.py`: does the jobs as a person would, answers Oakbloom's questions, and writes `report.md` with every answer, step and question.
  The checks find what is plainly wrong. **Every answer still has to be read.**
- `engine.js`: starts the installed engine and model a second time for the round (`--arcangel` for ArcAngel). It ends as soon as another model is loaded.
- `start.sh`: the throw-away Fedora computer the jobs run on. They install programs, delete files and empty the home folder, so `run.py` refuses to run
  anywhere else. Nothing of the real computer is seen in there, except the engine.

```bash
node test-setup/everyday/engine.js ~/everyday/engine &         # or any llama.cpp router on 127.0.0.1:9940
test-setup/everyday/start.sh ~/everyday/out                      # all jobs that have no result yet; --only snake,space  --where terminal  --again
touch ~/everyday/engine/stop
```

Not covered: the window itself (its buttons are in the `*_ui.js` tests), Windows, pictures and video, speech. Scan to CAD only with a small made-up bracket.
