# hackclub.rsvp
<img width="4224" height="2484" alt="image" src="https://github.com/user-attachments/assets/df2a8f4f-c32b-4a95-ab76-6091ab8a73ee" />

![hackatime](https://hackatime.hackclub.com/api/v1/badge/U0AFWJX9CP2/project/hackclub-rsvp,rsvp)
[![ci](https://github.com/alextheradu/hackclub-rsvp/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/alextheradu/hackclub-rsvp/actions/workflows/ci.yml)
![next.js](https://img.shields.io/github/package-json/dependency-version/alextheradu/hackclub-rsvp/next?logo=nextdotjs&label=next.js)
![typescript](https://img.shields.io/badge/typescript-3178c6?logo=typescript&logoColor=white)
![postgres](https://img.shields.io/badge/postgres-4169e1?logo=postgresql&logoColor=white)
[![license](https://img.shields.io/badge/license-MIT%20%2B%20Commons%20Clause-blue)](LICENSE)

the one Hack Club rsvp platform to rule them all!

[try it out at hackclub.rsvp](https://hackclub.rsvp)

## what is this for?

this platform is intended as a replacement (or a step up, if you will) for some other rsvp platforms that Hack Club ysws organizers would use to gauge interest for their programs. it works for both online ysws events and in-person meetups (like stardance expeditions).

say you're running a ysws. you can start taking rsvps at `yourysws.hackclub.rsvp` (even if you have no idea when it's starting yet). your kickoff call can have its own page at `yourysws.hackclub.rsvp/kickoff`, complete with its own questions and waitlist.

already made a site for your ysws? you can [embed an rsvp card](https://hackclub.rsvp/docs#widget) or make your own signup form using the [api](https://hackclub.rsvp/docs)!

## tech stack

- Next.js (App Router), React and TypeScript for the site and api
- Postgres for the data, with `pg` to run sql queries from Node.js
- Hack Club Auth for login, Nodemailer for email (im too broke for resend lmao) and the Slack api for dms and link previews
- Docker and Hack Club Orchard for deployment, plus Cloudflare for custom domains

## local development

you'll need:

- node 26 (see `.nvmrc`)
- a postgres database (`docker compose up -d --wait` starts one from `compose.yaml`, see below)
- a Hack Club Auth app (make one at [auth.hackclub.com](https://auth.hackclub.com)) with `http://localhost:3000/oauth/callback` as a redirect uri

run:

```bash
cp .env.example .env
```

if you're using the docker database, set this in `.env`:

```bash
DATABASE_URL=postgres://rsvp:rsvp@localhost:5435/rsvp
```

then, after filling out all of your env vars (see below)
run:

```bash
docker compose up -d --wait  
npm i
npm run migrate
npm run dev
```

stop the database with `docker compose stop`. and delete the data in it with  `docker compose down -v` (to save storage or wtv)

and open [localhost:3000](http://localhost:3000)!

> [!TIP]
> very cool fact i learned while making this project: if you set `ROOT_DOMAIN=localhost` in your `.env`, event pages work at `your-slug.localhost:3000`, just like `your-slug.hackclub.rsvp` in prod.

## env vars

| var                                                                    | needed?            | what it's for                                                                                                                                                      |
| ---------------------------------------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ROOT_DOMAIN`                                                          | yes                | the main domain, `hackclub.rsvp` in prod (or `localhost` locally)                                                                                                  |
| `DATABASE_URL`                                                         | yes                | postgres connection string                                                                                                                                         |
| `SESSION_SECRET`                                                       | yes                | signs login cookies, make it long and random (`openssl rand -hex 32`)                                                                                              |
| `HCA_CLIENT_ID`, `HCA_CLIENT_SECRET`                                   | yes                | your Hack Club Auth app                                                                                                                                            |
| `ADMIN_EMAILS`                                                         | no                 | comma-separated emails that can open the admin panel at `/admin`                                                                                                   |
| `HCA_REDIRECT_URI`                                                     | yes                | `http://localhost:3000/oauth/callback` locally                                                                                                                     |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`        | for emails         | smtp relay from your mail provider. if these are blank, emails just wait in the queue until you fill them in                                                       |
| `CF_TOKEN`, `CF_ZONE_ID`                                               | for custom domains | cloudflare for saas (see [custom domains](#custom-domains)). if blank, the domain jobs just stay off                                                               |
| `CF_MAX_DOMAINS`, `CF_DOMAIN_TTL_DAYS`                                 | no                 | cap on live custom domains and how many days each one lasts (both default to 90)                                                                                   |
| `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` | for uploads        | a cloudflare r2 bucket (s3 api) that stores event logos and fonts. keep the bucket private, the app serves the files itself. if blank, uploads are just turned off |
| `SLACK_BOT_TOKEN`, `SLACK_SIGNING_SECRET`                              | for slack          | your slack app (see [slack app setup](#slack-app-setup)). if blank, slack messages wait in the queue                                                               |
| `SLACK_ORGANIZER_CHANNEL_ID`                                           | no                 | channel new organizers get invited to on their first login                                                                                                         |
| `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`                                   | for docker         | a docker **build arg**, not a runtime var. make it once (`openssl rand -base64 32`) and keep it the same for every build                                           |
| `OUTBOX_RETRY_FAILED`                                                  | no                 | one-off: set to `slack` or `email,slack` to retry dead outbox jobs on the next start, then remove it                                                               |

> [!WARNING]
> never commit your `.env`! it's already gitignored, so just don't force-add it pretty please :)

## scripts

| script              | what it does                                              |
| ------------------- | --------------------------------------------------------- |
| `npm run dev`       | runs this project on a local port (3000 by default)       |
| `npm run build`     | compiles this project for production                      |
| `npm run start`     | runs the production build                                 |
| `npm run migrate`   | applies any new database migrations from `migrations/`    |
| `npm run lint`      | scans the codebase for bugs and style issues with eslint  |
| `npm run typecheck` | scans the codebase for TypeScript errors (`tsc --noEmit`) |
| `npm run test`      | runs the entire test suite once with vitest               |

## tests

some tests are pure functions and run anywhere, but the ones ending in `.db.test.ts` need a real postgres database. the database name **has** to end in `_test` (the tests wipe it between runs, so this keeps them away from your real data).

```bash
createdb rsvp_test
echo 'TEST_DATABASE_URL=postgres://localhost/rsvp_test' > .env.test
npm run test
```

## project layout

| folder         | what's in it                                                           |
| -------------- | ---------------------------------------------------------------------- |
| `src/app`      | pages and routes (dashboard, event pages, login)                       |
| `src/lib`      | the actual logic (rsvps, waitlist, emails, auth, csv, etc.)            |
| `src/proxy.ts` | routes `slug.hackclub.rsvp` and custom domains to the right event page |
| `src/jobs/`    | background jobs for custom domains (check, expire, clean up)           |
| `migrations/`  | sql migrations, run in order by `npm run migrate`                      |
| `scripts/`     | the migration runner                                                   |
| `tests/`       | all of the tests                                                       |
| `docs/`        | plans and docs (like the api)                                          |

(yes yes i know this is a sign of an ai readme but i believe its useful for ppl who wanna make changes to this app)

## slack app setup

make an app at [api.slack.com/apps](https://api.slack.com/apps) and install it in the workspace:

1. **bot token scopes:** `chat:write`, `im:write`, `users:read`, `links:read`, `links:write`, `channels:read`, `groups:read`, `channels:manage`, `groups:write`, `channels:join`
2. **event subscriptions:** turn it on, set the request url to `https://hackclub.rsvp/api/slack/events`, and subscribe to the `link_shared` and `app_home_opened` bot events
3. **app unfurl domains** (also under event subscriptions): add `hackclub.rsvp`. that covers every `slug.hackclub.rsvp` too
4. **interactivity:** turn it on and set the request url to `https://hackclub.rsvp/api/slack/interactivity` (this is what the rsvp buttons in link previews hit)
5. **app home:** turn on the home tab. organizers see and manage their events there
6. install it, then copy the **bot user oauth token** into `SLACK_BOT_TOKEN` and the **signing secret** (under basic information) into `SLACK_SIGNING_SECRET`

people can rsvp from slack without ever opening the website: the first click makes them a slack-only user (slack id and name, no email), and they get their details by dm. if they sign in later, that becomes their real account. making and managing events still needs a sign-in.

for an event's channel invites to work, the bot has to be in that channel. it joins public channels by itself; a private one needs `/invite @your-bot`.

## custom domains

organizers can attach their own subdomain to an event from its settings. they add a CNAME from it to `domains.hackclub.rsvp`, and cloudflare issues the certificate. this needs [cloudflare for saas](https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/) turned on for the zone and an api token that can edit custom hostnames (`CF_TOKEN`, `CF_ZONE_ID`).

- at most 90 domains are live at once (cloudflare starts charging after 100), one per event
- every domain expires after 90 days; the organizer gets an email 10 days before, and the event keeps working at `slug.hackclub.rsvp` afterwards
- login only happens on `hackclub.rsvp`. someone rsvp'ing on a custom domain signs in there and gets handed back with a short-lived token

## api

there's a small api at `/api/v1` for ysws sites that want their own signup page: read an event, list attendees, create and cancel rsvps. make an api key in an event's settings, and read the docs at [hackclub.rsvp/docs](https://hackclub.rsvp/docs) 👍

## deployment

this runs on hack club orchard using the `Dockerfile` in this repo (any docker host works, it ran on [dokploy](https://dokploy.com) before). when the container starts, it automatically runs any new migrations and then starts the server, so you don't have to manually run the migrations. set all the env vars from `.env.example` on the deployment, and make sure `HCA_REDIRECT_URI` points to `https://hackclub.rsvp/oauth/callback` (or your local link).

`NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` goes in as a build arg, and the build fails without it. keep it the same between deploys, or forms on pages people already have open break when the next replica answers.

## contributing

prs are welcome! read [CONTRIBUTING.md](CONTRIBUTING.md) first. before you open one, make sure these all pass:

```bash
npm run lint
npm run typecheck
npm run test
```

found a security problem? please report it to me privately, see [SECURITY.md](SECURITY.md).

## license

[MIT with Commons Clause v1.0](LICENSE) © Alex Radu. You can use, modify, and share the code under these terms. Selling the software or charging for a hosted version of it requires separate permission.
