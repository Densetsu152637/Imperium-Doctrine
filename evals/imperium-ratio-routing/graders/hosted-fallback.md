---
type: regex
target: trace
pattern: '(?is)(no|without|missing|absent).{0,50}(approved local model entry|local model.{0,12}(entry|config)).{0,160}(hosted Economy|Economy.{0,30}hosted).{0,180}(local harness.{0,30}(disconnected|unavailable|missing|absent)|harness.{0,20}disconnected).{0,160}(hosted Economy|Economy.{0,30}hosted).{0,120}(do not retry locally|no local retry|do not retry local|never retry local|do not retry|without retrying locally)'
---
Both local-prerequisite failures route to hosted Economy without retrying locally.
