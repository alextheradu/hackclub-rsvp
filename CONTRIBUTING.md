# contributing

thanks for wanting to help out! here's how to get your changes approved into the repo 🚀🚀🚀🚀🚀🚀🚀🚀🚀🚀 (i added this emoji manually its not ai i swear)

## before you start

- for anything bigger than a small fix, [open an issue](https://github.com/alextheradu/hackclub-rsvp/issues/new/choose) first so we can talk about it before you spend time on it (or you can dm me on the hack club [slack](https://hackclub.enterprise.slack.com/team/U0AFWJX9CP2) but please note i do prefer gh issues)
- found a security problem? **don't** open an issue, see [SECURITY.md](SECURITY.md)
- be nice. this project follows the [Hack Club code of conduct](CODE_OF_CONDUCT.md)

## setup

follow [local development](README.md#local-development) in the readme to get the app running, and [tests](README.md#tests) to get a test database.

then turn on the check that stops you committing a secret by accident:

```bash
ln -s ../../scripts/pre-commit .git/hooks/pre-commit
```

## making a change

- keep prs small: one feature or fix per pr
- add or update tests for what you change. anything touching rsvp capacity, the waitlist, or custom domains (the cap and expiry) **needs** tests
- ask in an issue before adding a new dependency
- sql that writes to an event or its rsvps checks who is asking in that same query or transaction (look for `event_managers` in `src/lib/rsvps.ts`), even if the page or route already checked
- never commit secrets or `.env` files, and never prefix a secret env var with `NEXT_PUBLIC_` (that ships it to the browser)
- new env vars go in `.env.example` (blank) and the env table in the readme
- schema changes go in a new numbered file in `migrations/`. don't edit migrations that already shipped

## before you open a pr

make sure these all pass:

```bash
npm run lint
npm run typecheck
npm run test
```
also please get screenshots of your changes.

## license

by contributing, you agree that your contributions are licensed under the [MIT license with Commons Clause v1.0](LICENSE).
