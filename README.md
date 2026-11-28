# TurfBook — Server

Express API for TurfBook, the sports turf booking project from the Assignment 9 incubator session.

📄 **[Session handout (PDF)](docs/Assignment-9-Incubator-Handout.pdf)**: what you learn, the project requirements, AI tools and a pre-submit checklist.

Client repository: https://github.com/JawadJisan/turfbook-client

**Stack:** Node.js, Express 5, MongoDB driver, jose (JWT verify), Stripe.

## Setup

You need Node.js 22 or newer, a MongoDB Atlas cluster and a Stripe account (test mode).
Clone both repositories into one folder:

```bash
git clone https://github.com/JawadJisan/turfbook-client.git client
git clone https://github.com/JawadJisan/turfbook-server.git server
```

1. **Client** (first terminal)
   ```bash
   cd client
   npm install
   cp .env.example .env     # fill in the values
   npm run dev              # http://localhost:3000
   ```
2. **Server** (second terminal)
   ```bash
   cd server
   npm install
   cp .env.example .env     # fill in the values
   npm run dev              # http://localhost:5000
   ```
3. **Test data** (third terminal, in `server`, while the client is running)
   ```bash
   npm run seed
   ```
   This creates `admin@turfbook.test`, `owner@turfbook.test` and `player@turfbook.test` with the password `Test1234`
   (set `SEED_PASSWORD` to use your own, and always do that on a deployed site), plus sample turfs.

Notes:

- `MONGODB_URI` and `DB_NAME` must be the same in both `.env` files.
- In Atlas, add your IP address under **Network Access**.
- Image upload needs a free key from https://api.imgbb.com.
- Google login is optional. Redirect URI: `http://localhost:3000/api/auth/callback/google`.
- Stripe test card: `4242 4242 4242 4242`, any future date, any CVC.
- Never commit `.env`.

## Two versions of the same server

- `main.js`: everything in one file (`npm run dev:main`)
- `index.js` + `src/`: split into routes, middleware and database (`npm run dev`)

Run one at a time; both use the same port.

## API

| Route | Access |
|---|---|
| `GET /turfs`, `GET /turfs/:id`, `GET /turfs/:id/booked-slots` | Public |
| `GET /turfs/mine`, `POST /turfs`, `PATCH /turfs/:id`, `PATCH /turfs/:id/active`, `DELETE /turfs/:id` | Owner |
| `POST /bookings`, `GET /bookings/my`, `PATCH /bookings/:id/cancel` | Player |
| `GET /bookings/owner`, `PATCH /bookings/:id/status` | Owner |
| `POST /payments/checkout`, `POST /payments/checkout-verify`, `GET /payments/my` | Player |
| `/admin/stats`, `/admin/users`, `/admin/turfs`, `/admin/bookings`, `/admin/payments` | Admin |

## Branches

- `main`: the finished project, with explanation comments (in Bangla) above the code
- `starter`: where the session began, so you can practise from it (`git switch starter`)

> Do not submit TurfBook as your assignment. Take the ideas and build your own theme, design and code.
