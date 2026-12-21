# Security Policy

## Scope

`crypto-candles-cli` reads public candlestick market data through the Siebly TypeScript SDKs and never requires API keys or secrets.

If you extend this library in your own application to call private or trading endpoints on any Siebly SDK:

- Always restrict API keys with strict IP whitelists.
- Grant API keys only the minimum permissions needed for the required capabilities (for example, read-only permissions when you do not place orders).
- Never commit API keys, secrets, or passphrases to source control, and keep them out of logs and shell history.

## Supported versions

| Version | Supported |
| --- | --- |
| 0.1.x | Yes |

## Reporting a vulnerability

If you find a security issue in this repository, please open a private security advisory on GitHub at https://github.com/harbourlark/crypto-candles-cli/security/advisories/new rather than a public issue.
