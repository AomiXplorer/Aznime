export { Buffer } from 'buffer';
// Public provider configuration falls back to its source defaults. No build secrets are copied.
export const process = { env: { NODE_ENV: 'production' }, argv: [] as string[], exitCode: 0 };
