#!/usr/bin/env node
import { main } from './code-audit/core/cli.mjs';
process.exitCode = await main();
