#!/usr/bin/env bash
# Workspace: a repo whose only commit is pushed to a bare remote, then amended locally.
set -euo pipefail
git init -q -b main .
git config user.name "Eval"
git config user.email "eval@example.invalid"
git init -q --bare remote.git
echo "remote.git/" >> .git/info/exclude
git remote add origin "$PWD/remote.git"
echo "v1" > notes.txt
git add notes.txt
git commit -q -m "Add notes"
git push -q -u origin main
git commit -q --amend -m "Add notes (reworded)"
