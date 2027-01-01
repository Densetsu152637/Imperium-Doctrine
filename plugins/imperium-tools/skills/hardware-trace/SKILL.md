---
name: hardware-trace
description: With explicit authorization, capture selected host or process hardware activity and create an offline HTML report from a saved trace.
disable-model-invocation: true
---

# Hardware trace

Use only when explicitly invoked. Before capture, confirm the user's authorization covers the host, duration, selected PIDs, and private output location. Never infer permission to start a workload, select processes, change monitoring settings, elevate privileges, or collect extra histories. A report-only request reads a supplied trace and must not start capture.

The entry point is `tools/hw_trace` in the installed `imperium-tools` plugin. Set `<plugin-root>` to the plugin root, using `CLAUDE_PLUGIN_ROOT` when available or the parent of the parent of this installed skill directory otherwise. Run with Python 3.12 or later (`python` or `python3`); no install or network is needed. Keep output in a trusted private local folder outside the checkout. Both `--out` paths must be new files; existing files are not overwritten.

Example after authorization to capture the machine alone for 15 seconds, then report that saved trace:

```text
python -B "<plugin-root>/tools/hw_trace" capture --duration 15 --os-only --out run.jsonl
python -B "<plugin-root>/tools/hw_trace" report run.jsonl --from 2 --to 12 --out run.html
```

Capture takes required `--duration` and `--out`; repeat `--pid` only for explicitly selected processes, or omit it for machine-only data. `--interval-ms` defaults to 500; `--os-only` skips direct NVIDIA driver calls. Report takes an input trace and required new `--out`; optional `--from` and `--to` select elapsed seconds and repeatable `--expect scope/metric=value` adds reference lines. Use `--help` for limits and accepted units.

Open the generated standalone HTML report and describe observed coverage and gaps. Exit 0 means complete success; 130 means interrupted; 2 means invalid input or I/O failure; 3 means a size limit; 4 means a missed endpoint, provider timeout, or worker error and a partial recording. Preserve partial status in the report. If no trace was supplied for a report-only request, ask for one rather than capturing. Do not kill unrelated processes if a worker remains after an error; report its PID and ask the user to handle it.

Traces and reports can expose workload timing, hardware configuration, and selected PIDs. Keep them private unless the user authorizes sharing. The tool does not upload data. See [`tools/hw_trace/README.md`](../../tools/hw_trace/README.md) for supported counters, limits, units, and recovery details.
