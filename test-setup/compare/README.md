# Two models, the same questions

`compare.js` runs one model at a time on a computer with Oakbloom installed (Windows or Linux) and writes down speed, memory, how long it thinks,
everyday jobs and CAD jobs. It uses the installed engine and model files, with settings, chats and files of its own in the folder given with `--out`.
It starts nothing when a model is loaded already, and ends when another one comes, when memory runs low (`--keep`, 5 GB) or when the file `OUT/stop` is there.
Every answer is kept in `OUT/<model>/`: the checks find what is plainly wrong, the answers still have to be read.
