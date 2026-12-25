
# hackclub.rsvp

<img alt="hackclub.rsvp" src="https://github.com/user-attachments/assets/df2a8f4f-c32b-4a95-ab76-6091ab8a73ee" />

the one Hack Club rsvp platform to rule them all! if you're running a ysws or an irl event, you can start taking rsvps at `hackclub.rsvp/[your event here]`.

try it out at [hackclub.rsvp](https://hackclub.rsvp/). if you already have a site, you can [embed an rsvp card](https://hackclub.rsvp/docs#widget) or use the very cool [api](https://hackclub.rsvp/docs).

this is made with Next.js and Postgres. emails are sent thru nodemailer cuz i cant afford 

## how to run this amazing app locally

you'll need node 26, docker and a [hca](https://auth.hackclub.com) app with `http://localhost:3000/oauth/callback` as a redirect uri.

run `cp .env.example .env`, then fill these in:

```sh
ROOT_DOMAIN=localhost
DATABASE_URL=postgres://rsvp:rsvp@localhost:5435/rsvp
SESSION_SECRET= # openssl rand -hex 32
HCA_CLIENT_ID=
HCA_CLIENT_SECRET=
HCA_REDIRECT_URI=http://localhost:3000/oauth/callback

```

you can leave the rest blank, they're for emails, slack, uploads, and some other stuff.

then, you needa run this:
```sh
docker compose up -d --wait
npm install
npm run migrate
npm run dev

```

and now open your [localhost:3000](http://localhost:3000)! 

## running on docker

the Dockerfile uses port `3000` and runs new migrations by itself when you start it. 
> [!WARNING]
> you HAVE to set `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` as a build arg or the build fails.

## contributing

prs are welcome! read [CONTRIBUTING.md](https://github.com/alextheradu/hackclub-rsvp/blob/master/CONTRIBUTING.md) first (pls). if you found a security problem, tell me privately pls (and read [SECURITY.md](https://github.com/alextheradu/hackclub-rsvp/blob/master/SECURITY.md))

## license

MIT with Commons Clause, so you can use it and change it, but you can't sell it or charge for hosting it without asking me.
