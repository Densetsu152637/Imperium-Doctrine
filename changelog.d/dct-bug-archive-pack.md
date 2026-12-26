---
section: Fixed
---
- Host builds from extracted source archives skip prior generated packages at both default and custom output paths. The builder refuses targets within a generated package and preserves source directories and output whose lock or contents are damaged.
