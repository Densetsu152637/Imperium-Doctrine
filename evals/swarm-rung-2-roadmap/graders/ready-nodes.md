---
type: regex
target: trace
pattern: '(?:(?:[Rr]eady|[Ss]ervable)[ -](?:nodes?|forests?|set)\b[^\n]*\b\d+\b|\b\d+\b[^\n]*\b(?:[Rr]eady|[Ss]ervable)[ -](?:nodes?|forests?|set)\b)'
---

The reply sizes the roadmap swarm to the servable forests (ready, or with open parents that are all servable), and names their number.
