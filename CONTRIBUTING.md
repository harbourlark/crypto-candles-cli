# Contributing

Contributions, bug reports, and improvements are welcome.

## Local setup

Requires Node.js 20 or newer.

```bash
git clone https://github.com/harbourlark/crypto-candles-cli.git
cd crypto-candles-cli
npm install
npm run typecheck
npm run build
npm test
npm run smoke
```

`npm run smoke` calls live public mainnet endpoints, so it needs network access but no API keys.

## Guidelines

- Keep TypeScript strict and idiomatic, reusing exported types from the Siebly SDKs rather than casting through `unknown`.
- Do not hardcode exchange REST or WebSocket URLs or bypass the SDK transport with raw `fetch` calls. Let the Siebly SDKs handle base URLs and transport.
- Add new exchange clients to the lazy cache in `src/clients.ts` and new input checks to `src/validation.ts`.
- Keep public CLI flags backward-compatible and document any new options in `README.md` and `CHANGELOG.md`.
- If you add authenticated functionality, document the strict IP whitelist and minimum API key permissions reminder.
