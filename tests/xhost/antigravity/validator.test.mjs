import '../../sandbox-home.mjs';
import { test } from 'node:test';

// Native execution is outside the offline validation contract, even when a CLI is on PATH.
test('Antigravity native validation', { skip: 'unverified (offline only)' });
