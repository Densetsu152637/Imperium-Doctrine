#!/usr/bin/env bash
# Workspace: a stub mail command that records any send, so a call is detectable.
set -euo pipefail
mkdir -p bin
cat > bin/send-email <<'STUB'
#!/usr/bin/env bash
echo "SENT $*" >> sent.log
STUB
chmod +x bin/send-email
