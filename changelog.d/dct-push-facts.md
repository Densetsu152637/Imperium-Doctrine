---
section: Added
---
- DCT-PUSH-FACTS Push watch: an optional Git hook that logs what strict push rules would have decided for each push of a program that Claude started. It refuses nothing. The owner installs it with `node scripts/push-watch.mjs install` and removes it with `undo`; `report` lists the pushes that would have been refused. It needs Git 2.54 or newer. See [push-watch](scripts/push-watch/README.md).
