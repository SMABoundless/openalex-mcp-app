# Security

## Reporting a problem

Please report a security problem privately, not in a public issue: on GitHub, open this repository's **Security** tab and choose **Report a vulnerability**. Include what you found, how to reproduce it, and which version (`package.json`) you ran.

You can expect a reply within a week. This is a one-person project, so a fix may take longer; you will be told what is planned.

## What to report

Anything that could expose a user's credentials or let someone else use them, for example:

- The OpenAlex API key (`OPENALEX_API_KEY`) or the shared secret (`MCP_AUTH_TOKEN`) appearing in output, logs, a view or an error message, or the key being sent anywhere but OpenAlex.
- The HTTP server being reachable from another computer without a secret or OAuth, or answering a web page or browser extension when it serves this computer only.
- A remote server answering `/mcp` without the shared secret or a valid OAuth token when one of them is set, accepting a token from the wrong issuer, audience or subject (`MCP_OAUTH_*`), or otherwise letting someone spend another person's OpenAlex budget.
- Text from a record being run as script or markup in a view, or a view loading content it should not.
- A request that makes the server contact a host it should not (see "Other services contacted" in the README).

## Supported versions

Only the latest commit on `main` gets fixes.
