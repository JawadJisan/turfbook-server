# TurfBook — Server

Express API for TurfBook.

**Stack:** Node.js, Express 5, MongoDB driver, jose (JWT verify), Stripe.

## Run

```bash
npm install
cp .env.example .env   # fill in the values
npm run dev            # http://localhost:5000
npm run seed           # test accounts + sample turfs (client must be running)
```

## API

| Route | Access |
|---|---|
| `GET /turfs`, `GET /turfs/:id`, `GET /turfs/:id/booked-slots` | Public |
| `GET /turfs/mine`, `POST /turfs`, `PATCH /turfs/:id`, `PATCH /turfs/:id/active`, `DELETE /turfs/:id` | Owner |
| `POST /bookings`, `GET /bookings/my`, `PATCH /bookings/:id/cancel` | Player |
| `GET /bookings/owner`, `PATCH /bookings/:id/status` | Owner |
| `POST /payments/checkout`, `POST /payments/checkout-verify`, `GET /payments/my` | Player |
| `/admin/stats`, `/admin/users`, `/admin/turfs`, `/admin/bookings`, `/admin/payments` | Admin |
