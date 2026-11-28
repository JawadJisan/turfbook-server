// express: server ও route বানানোর framework
// cors: অন্য origin (যেমন :3000) থেকে browser request অনুমতি দেওয়া
// dotenv/config: .env file-এর মান process.env-এ বসায়
// ==================================================================
// এই file-এ পুরো backend। ওপর থেকে নিচে পড়ার ক্রম:
//   1. import ও app setup
//   2. database ও collection
//   3. helper function (ছোট কাজের function, বারবার লাগে)
//   4. JWT ও role middleware
//   5. API: turfs -> bookings -> payments -> admin
//   6. 404, error handler, listen
// প্রতিটা API-র গঠন একই:  যাচাই -> database-এর কাজ -> response
// helper গুলোর ব্যাখ্যা function-এর ঠিক ওপরেই আছে
// ==================================================================

// TurfBook server — সব code এক file-এ (HireLoop module-এর মতো)।
// একই server-এর সাজানো version: index.js + src/ (routes, middleware, db)।
// চালাতে: npm run dev:main
import express from 'express';
import cors from 'cors';
import 'dotenv/config';
// MongoClient: database-এর সাথে connection। ObjectId: MongoDB-র _id-র type
import { MongoClient, ObjectId } from 'mongodb';
// jose: JWT যাচাই করার library
import { createRemoteJWKSet, jwtVerify } from 'jose';
import Stripe from 'stripe';

// secret key শুধু server-এ থাকে। client-এ গেলে যে কেউ আপনার নামে charge করতে পারবে
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

const app = express();
const port = process.env.PORT || 5000;

// middleware
app.use(cors({ origin: process.env.CLIENT_URL }));
// request-এর JSON body পড়ে req.body-তে রাখে। এটা না থাকলে req.body undefined
app.use(express.json());

// নিজে থেকে প্রথম query-র সময় connect হয়, তাই আলাদা connect() লাগে না
// ================= database =================
const client = new MongoClient(process.env.MONGODB_URI);
const database = client.db(process.env.DB_NAME || 'turfbook');

const users = database.collection('user'); // Better Auth বানায়
const turfs = database.collection('turfs');
const bookings = database.collection('bookings');
const payments = database.collection('payments');

// index = বইয়ের সূচিপত্র। unique index একই মানের দ্বিতীয় document ঢুকতে দেয় না।
// partialFilterExpression: শুধু holdsSlot: true booking-এর উপর নিয়ম খাটবে,
//   তাই cancel/reject হওয়া slot আবার book করা যায়।
// Promise.all: তিনটা কাজ একসাথে চালায়
// unique index: database নিজেই duplicate আটকায়
Promise.all([
    bookings.createIndex(
        { turfId: 1, date: 1, slot: 1 },
        { unique: true, partialFilterExpression: { holdsSlot: true } },
    ),
    payments.createIndex({ sessionId: 1 }, { unique: true }),
    payments.createIndex({ bookingId: 1 }, { unique: true }),
]).catch((err) => console.error('Index creation failed:', err.message));

// HELPER toObjectId: URL থেকে id আসে string হিসেবে, database-এ থাকে ObjectId।
// regex  /^[a-f\d]{24}$/i  মানে:
//   ^ শুরু,  [a-f\d] = a-f অথবা 0-9,  {24} = ঠিক ২৪টা,  $ শেষ,  i = ছোট/বড় হাতের দুটোই
// ভুল id-তে new ObjectId() error ছুড়ে server-এ 500 দিত; এখানে null দিই
// ================= helpers =================
const toObjectId = (id) =>
    typeof id === 'string' && /^[a-f\d]{24}$/i.test(id) ? new ObjectId(id) : null;

// HELPER escapeRegex: search text দিয়ে regex বানাই। regex-এ  . * + ? ^ $ { } ( ) | [ ] \  এর
// বিশেষ অর্থ আছে। প্রতিটার আগে \ বসিয়ে সাধারণ অক্ষর বানাই।
//   g = সব match,  $& = যে অক্ষরটা মিলল সেটাই
// উদাহরণ: "turf (A)"  ->  "turf \(A\)"।  এটা না করলে শুধু "(" লিখলেই server error
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// অনুমোদিত sport-এর তালিকা; এর বাইরে কিছু save হবে না
const SPORTS = ['Football', 'Cricket', 'Badminton', 'Basketball'];
// সবাই যা দেখতে পারবে তার শর্ত। public query-তে সবসময় এটা যোগ হয়
const PUBLIC = { status: 'approved', isActive: true };
// নির্দিষ্ট time slot; client নিজের মতো সময় পাঠাতে পারবে না
const SLOTS = ['06:00 - 07:30', '08:00 - 09:30', '16:00 - 17:30', '18:00 - 19:30', '20:00 - 21:30'];

// পড়ার নিয়ম:  নতুন status : আগে যা থাকতে হবে
// confirmed-এ যেতে আগে pending, completed-এ যেতে আগে confirmed
// owner কোন status থেকে কোন status-এ নিতে পারে
const OWNER_TRANSITIONS = { confirmed: 'pending', rejected: 'pending', completed: 'confirmed' };

// HELPER readTurfBody: req.body-র সবকিছু নিই না, শুধু ৬টা field।
//   String(x || '').trim() : না থাকলে খালি string, দুই পাশের space বাদ
//   Number(x) : "25" -> 25,  "abc" -> NaN (NaN > 0 false, তাই বাতিল)
// সব ঠিক থাকলে object, না হলে null ফেরত
// client-এর পাঠানো data থেকে শুধু অনুমোদিত field নিই
const readTurfBody = (body = {}) => {
    const data = {
        name: String(body.name || '').trim(),
        sport: String(body.sport || ''),
        area: String(body.area || '').trim(),
        description: String(body.description || '').trim(),
        image: String(body.image || '').trim(),
        pricePerSlot: Number(body.pricePerSlot),
    };
    const valid =
        data.name && data.area && data.description && data.image &&
        SPORTS.includes(data.sport) && data.pricePerSlot > 0;
    return valid ? data : null;
};

// JWKS = Next.js-এর public key-র তালিকা। jose এটা এনে cache করে রাখে
// ================= JWT & role middleware =================
const CLIENT_URL = process.env.CLIENT_URL;
const JWKS = createRemoteJWKSet(new URL(`${CLIENT_URL}/api/auth/jwks`));

// MIDDLEWARE: route-এর আগে চলে। next() ডাকলে পরের ধাপ, response পাঠালে এখানেই শেষ
// তুমি কে? না পারলে 401
const verifyToken = async (req, res, next) => {
    // header দেখতে "Bearer abc.def.ghi"। split(' ')[1] = space-এর পরের অংশ।
    // ?. (optional chaining): header না থাকলে error না দিয়ে undefined
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).send({ message: 'Unauthorized' });

    // jwtVerify যাচাই করে: signature, issuer (কে বানাল), audience (কার জন্য), মেয়াদ।
    // যেকোনো একটা ভুল হলে error, তখন 401
    let payload;
    try {
        ({ payload } = await jwtVerify(token, JWKS, { issuer: CLIENT_URL, audience: CLIENT_URL }));
    } catch {
        return res.status(401).send({ message: 'Invalid or expired token' });
    }

    // payload.sub = token-এর ভেতরের user id
    // সর্বশেষ role ও block অবস্থা database থেকে
    const userId = toObjectId(payload.sub);
    const user = userId && (await users.findOne({ _id: userId }));
    if (!user) return res.status(401).send({ message: 'Unauthorized' });
    if (user.isBlocked) return res.status(403).send({ message: 'Your account is blocked' });

    // পরের middleware ও route এখান থেকে জানবে কে request করেছে
    req.user = { id: user._id.toString(), name: user.name, email: user.email, role: user.role };
    next();
};

// HELPER verifyRole: function যে function বানায়। role দিলে সেই role-এর middleware ফেরত দেয়,
// তাই তিন role-এর জন্য তিনবার একই code লিখতে হয় না
// অনুমতি আছে? না থাকলে 403 (verifyToken-এর পরে বসবে)
const verifyRole = (role) => (req, res, next) => {
    if (req.user.role !== role) return res.status(403).send({ message: 'Forbidden' });
    next();
};

const verifyPlayer = verifyRole('player');
const verifyOwner = verifyRole('owner');
const verifyAdmin = verifyRole('admin');

app.get('/', (req, res) => {
    res.send('TurfBook server is running');
});

// GET /turfs?search=mirpur&sport=Football&sort=price_asc&page=2
// req.query = URL-এর ? এর পরের অংশ
// ================= turfs related apis =================
// search, filter, sort, pagination — সব database-এ
app.get('/turfs', async (req, res) => {
    const { search, sport, sort } = req.query;
    // { ...PUBLIC } = কপি। তারপর শর্ত যোগ করি, আসল PUBLIC বদলায় না
    const query = { ...PUBLIC };

    // $regex: আংশিক মিল,  $options 'i': ছোট-বড় হাতের পার্থক্য নেই,  $or: নাম অথবা এলাকা
    if (search) {
        const regex = { $regex: escapeRegex(String(search)), $options: 'i' };
        query.$or = [{ name: regex }, { area: regex }];
    }
    if (sport) query.sport = String(sport);

    // 1 = ছোট থেকে বড়, -1 = বড় থেকে ছোট
    const sortOptions = {
        price_asc: { pricePerSlot: 1 },
        price_desc: { pricePerSlot: -1 },
        newest: { createdAt: -1 },
    };

    // pagination: limit সর্বোচ্চ ৫০, page কমপক্ষে ১।  skip = আগের page-গুলোর item বাদ
    const limit = Math.min(Number(req.query.limit) || 9, 50);
    const page = Math.max(Number(req.query.page) || 1, 1);

    const [items, total] = await Promise.all([
        turfs.find(query).sort(sortOptions[sort] || sortOptions.newest).skip((page - 1) * limit).limit(limit).toArray(),
        turfs.countDocuments(query),
    ]);

    res.send({ items, total, page, totalPages: Math.ceil(total / limit) });
});

// এখান থেকে route-এর মাঝখানে middleware: আগে login যাচাই, তারপর owner কিনা
// ⚠️ '/turfs/mine' অবশ্যই '/turfs/:id'-এর আগে
app.get('/turfs/mine', verifyToken, verifyOwner, async (req, res) => {
    const result = await turfs.find({ ownerId: req.user.id }).sort({ createdAt: -1 }).toArray();
    res.send(result);
});

app.get('/turfs/mine/:id', verifyToken, verifyOwner, async (req, res) => {
    const _id = toObjectId(req.params.id);
    const turf = _id && (await turfs.findOne({ _id, ownerId: req.user.id }));
    if (!turf) return res.status(404).send({ message: 'Turf not found' });
    res.send(turf);
});

// :id = URL parameter, req.params.id দিয়ে পাই
app.get('/turfs/:id', async (req, res) => {
    const _id = toObjectId(req.params.id);
    const turf = _id && (await turfs.findOne({ _id, ...PUBLIC }));
    if (!turf) return res.status(404).send({ message: 'Turf not found' });
    res.send(turf);
});

// .project: শুধু slot field আনি।  .map: object-এর list থেকে string-এর list
app.get('/turfs/:id/booked-slots', async (req, res) => {
    const result = await bookings
        .find({ turfId: req.params.id, date: String(req.query.date), holdsSlot: true })
        .project({ slot: 1, _id: 0 })
        .toArray();
    res.send(result.map((b) => b.slot));
});

// নতুন turf: যাচাই করা data + server-এর বসানো field। 201 = তৈরি হয়েছে
app.post('/turfs', verifyToken, verifyOwner, async (req, res) => {
    const data = readTurfBody(req.body);
    if (!data) return res.status(400).send({ message: 'All fields are required' });

    const result = await turfs.insertOne({
        ...data,
        ownerId: req.user.id, // token থেকে, client থেকে নয়
        ownerName: req.user.name,
        ownerEmail: req.user.email,
        status: 'pending',
        isActive: true,
        createdAt: new Date(),
    });
    res.status(201).send(result);
});

// $set: শুধু দেওয়া field বদলায়। matchedCount 0 মানে নেই অথবা অন্যের turf
app.patch('/turfs/:id', verifyToken, verifyOwner, async (req, res) => {
    const _id = toObjectId(req.params.id);
    const data = readTurfBody(req.body);
    if (!_id || !data) return res.status(400).send({ message: 'Invalid data' });

    // ownership check: filter-এ ownerId
    const result = await turfs.updateOne({ _id, ownerId: req.user.id }, { $set: { ...data, status: 'pending' } });
    if (!result.matchedCount) return res.status(404).send({ message: 'Turf not found' });
    res.send(result);
});

app.patch('/turfs/:id/active', verifyToken, verifyOwner, async (req, res) => {
    const _id = toObjectId(req.params.id);
    if (!_id) return res.status(400).send({ message: 'Invalid id' });
    const result = await turfs.updateOne(
        { _id, ownerId: req.user.id },
        { $set: { isActive: Boolean(req.body.isActive) } },
    );
    if (!result.matchedCount) return res.status(404).send({ message: 'Turf not found' });
    res.send(result);
});

app.delete('/turfs/:id', verifyToken, verifyOwner, async (req, res) => {
    const _id = toObjectId(req.params.id);
    if (!_id) return res.status(400).send({ message: 'Invalid id' });
    const result = await turfs.deleteOne({ _id, ownerId: req.user.id });
    if (!result.deletedCount) return res.status(404).send({ message: 'Turf not found' });
    res.send(result);
});

// booking-এর ধাপ: turf আছে? তারিখ ঠিক? slot ঠিক? phone আছে? তারপর insert
// ================= bookings related apis =================
app.post('/bookings', verifyToken, verifyPlayer, async (req, res) => {
    const { turfId, date, slot, phone, note } = req.body || {};

    const _id = toObjectId(turfId);
    const turf = _id && (await turfs.findOne({ _id, ...PUBLIC }));
    if (!turf) return res.status(404).send({ message: 'Turf not available' });

    // en-CA locale তারিখ দেয় YYYY-MM-DD আকারে; এই আকারে string তুলনা (date < today) ঠিক কাজ করে।
    // timeZone না দিলে Vercel-এর server UTC সময় ধরত
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < today) {
        return res.status(400).send({ message: 'Choose today or a future date' });
    }
    if (!SLOTS.includes(slot)) return res.status(400).send({ message: 'Invalid time slot' });
    if (!phone) return res.status(400).send({ message: 'Phone number is required' });

    // আগে খুঁজে পরে insert করলে দুইজন একসাথে ঢুকে যেতে পারত। তাই সরাসরি insert,
    // duplicate হলে unique index error code 11000 দেয়; 409 = conflict
    try {
        const result = await bookings.insertOne({
            turfId,
            turfName: turf.name,
            turfImage: turf.image,
            area: turf.area,
            price: turf.pricePerSlot, // ⚠️ দাম database থেকে
            ownerId: turf.ownerId,
            playerId: req.user.id,
            playerName: req.user.name,
            playerEmail: req.user.email,
            date,
            slot,
            phone: String(phone),
            note: String(note || ''),
            status: 'pending',
            paymentStatus: 'unpaid',
            holdsSlot: true,
            createdAt: new Date(),
        });
        res.status(201).send(result);
    } catch (err) {
        if (err.code === 11000) return res.status(409).send({ message: 'This slot is already booked' });
        throw err;
    }
});

// কার booking সেটা token থেকে; URL থেকে নয়
app.get('/bookings/my', verifyToken, verifyPlayer, async (req, res) => {
    const result = await bookings.find({ playerId: req.user.id }).sort({ createdAt: -1 }).toArray();
    res.send(result);
});

app.get('/bookings/owner', verifyToken, verifyOwner, async (req, res) => {
    const result = await bookings.find({ ownerId: req.user.id }).sort({ createdAt: -1 }).toArray();
    res.send(result);
});

// শর্ত filter-এর ভেতরেই: আমার + pending। না মিললে কিছুই বদলায় না
app.patch('/bookings/:id/cancel', verifyToken, verifyPlayer, async (req, res) => {
    const _id = toObjectId(req.params.id);
    if (!_id) return res.status(400).send({ message: 'Invalid id' });

    const result = await bookings.updateOne(
        { _id, playerId: req.user.id, status: 'pending' },
        { $set: { status: 'cancelled', holdsSlot: false } },
    );
    if (!result.modifiedCount) {
        return res.status(409).send({ message: 'Only your pending booking can be cancelled' });
    }
    res.send(result);
});

app.patch('/bookings/:id/status', verifyToken, verifyOwner, async (req, res) => {
    const _id = toObjectId(req.params.id);
    const { status } = req.body || {};
    // Object.hasOwn: status টা তালিকার নিজস্ব key কিনা।
    // না দেখলে "toString" পাঠালেও object থেকে একটা মান পাওয়া যেত
    const requiredCurrent = Object.hasOwn(OWNER_TRANSITIONS, status) && OWNER_TRANSITIONS[status];
    if (!_id || !requiredCurrent) return res.status(400).send({ message: 'Invalid request' });

    const filter = { _id, ownerId: req.user.id, status: requiredCurrent };
    if (status === 'completed') filter.paymentStatus = 'paid';

    const update = { status };
    if (status === 'rejected') update.holdsSlot = false;

    const result = await bookings.updateOne(filter, { $set: update });
    if (!result.modifiedCount) return res.status(409).send({ message: 'This status change is not allowed' });
    res.send(result);
});

// Stripe-এর নিজের page-এর link বানাই; card-এর তথ্য আমাদের server-এ আসে না
// ================= payments related apis =================
app.post('/payments/checkout', verifyToken, verifyPlayer, async (req, res) => {
    const _id = toObjectId(req.body?.bookingId);
    const booking =
        _id &&
        (await bookings.findOne({ _id, playerId: req.user.id, status: 'confirmed', paymentStatus: 'unpaid' }));
    if (!booking) return res.status(409).send({ message: 'This booking cannot be paid' });

    const session = await stripe.checkout.sessions.create({
        mode: 'payment',
        customer_email: req.user.email,
        line_items: [
            {
                quantity: 1,
                price_data: {
                    currency: 'usd',
                    unit_amount: Math.round(booking.price * 100), // cent-এ
                    product_data: { name: `${booking.turfName} (${booking.date}, ${booking.slot})` },
                },
            },
        ],
        // {CHECKOUT_SESSION_ID} অংশটা Stripe নিজে আসল id দিয়ে বদলে দেয়
        metadata: { bookingId: booking._id.toString(), playerId: req.user.id },
        success_url: `${process.env.CLIENT_URL}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${process.env.CLIENT_URL}/payment/cancel`,
    });

    res.send({ url: session.url });
});

// success page-এর URL যে কেউ হাতে লিখতে পারে, তাই Stripe-কে জিজ্ঞেস করে নিশ্চিত হই
app.post('/payments/checkout-verify', verifyToken, verifyPlayer, async (req, res) => {
    const { sessionId } = req.body || {};
    if (!sessionId) return res.status(400).send({ message: 'Session ID is required' });

    const session = await stripe.checkout.sessions.retrieve(sessionId);
    if (session.metadata.playerId !== req.user.id) return res.status(403).send({ message: 'Forbidden' });
    if (session.payment_status !== 'paid') return res.status(402).send({ message: 'Payment not completed' });

    const { bookingId } = session.metadata;
    const booking = await bookings.findOne({ _id: toObjectId(bookingId) });
    if (!booking) return res.status(404).send({ message: 'Booking not found' });

    // reload করলে যেন দুইবার save না হয়
    if (!(await payments.findOne({ bookingId }))) {
        try {
            await payments.insertOne({
                sessionId,
                bookingId,
                transactionId: session.payment_intent,
                amount: session.amount_total / 100,
                currency: session.currency,
                playerId: booking.playerId,
                playerName: booking.playerName,
                playerEmail: booking.playerEmail,
                ownerId: booking.ownerId,
                turfName: booking.turfName,
                status: 'paid',
                paidAt: new Date(),
            });
        } catch (err) {
            if (err.code !== 11000) throw err;
        }
    }

    await bookings.updateOne({ _id: booking._id }, { $set: { paymentStatus: 'paid' } });
    res.send(await payments.findOne({ bookingId }));
});

app.get('/payments/my', verifyToken, verifyPlayer, async (req, res) => {
    const result = await payments.find({ playerId: req.user.id }).sort({ paidAt: -1 }).toArray();
    res.send(result);
});

// countDocuments: গোনা।  aggregate $group: দলে ভাগ করে হিসাব।
// _id: null = সব একটাই দল ($sum amount = মোট আয়);  _id: '$sport' = প্রতি sport আলাদা দল
// ================= admin related apis =================
app.get('/admin/stats', verifyToken, verifyAdmin, async (req, res) => {
    const [totalUsers, totalTurfs, pendingTurfs, totalBookings, revenue, bySport] = await Promise.all([
        users.countDocuments(),
        turfs.countDocuments(),
        turfs.countDocuments({ status: 'pending' }),
        bookings.countDocuments(),
        payments.aggregate([{ $group: { _id: null, total: { $sum: '$amount' } } }]).toArray(),
        turfs.aggregate([{ $group: { _id: '$sport', count: { $sum: 1 } } }]).toArray(),
    ]);
    res.send({
        totalUsers,
        totalTurfs,
        pendingTurfs,
        totalBookings,
        revenue: revenue[0]?.total || 0,
        bySport: bySport.map((s) => ({ sport: s._id, count: s.count })),
    });
});

app.get('/admin/users', verifyToken, verifyAdmin, async (req, res) => {
    const query = {};
    if (req.query.search) {
        const regex = { $regex: escapeRegex(String(req.query.search)), $options: 'i' };
        query.$or = [{ name: regex }, { email: regex }];
    }
    if (req.query.role) query.role = String(req.query.role);

    res.send(await users.find(query).sort({ createdAt: -1 }).toArray());
});

// includes: শুধু এই তিনটা role গ্রহণযোগ্য
app.patch('/admin/users/:id/role', verifyToken, verifyAdmin, async (req, res) => {
    const _id = toObjectId(req.params.id);
    const { role } = req.body || {};
    if (!_id || !['player', 'owner', 'admin'].includes(role)) {
        return res.status(400).send({ message: 'Invalid request' });
    }
    if (req.params.id === req.user.id) return res.status(400).send({ message: 'You cannot change your own role' });
    res.send(await users.updateOne({ _id }, { $set: { role } }));
});

app.patch('/admin/users/:id/block', verifyToken, verifyAdmin, async (req, res) => {
    const _id = toObjectId(req.params.id);
    if (!_id) return res.status(400).send({ message: 'Invalid id' });
    if (req.params.id === req.user.id) return res.status(400).send({ message: 'You cannot block yourself' });
    res.send(await users.updateOne({ _id }, { $set: { isBlocked: Boolean(req.body?.isBlocked) } }));
});

app.get('/admin/turfs', verifyToken, verifyAdmin, async (req, res) => {
    const query = req.query.status ? { status: String(req.query.status) } : {};
    res.send(await turfs.find(query).sort({ createdAt: -1 }).toArray());
});

app.patch('/admin/turfs/:id/status', verifyToken, verifyAdmin, async (req, res) => {
    const _id = toObjectId(req.params.id);
    const { status } = req.body || {};
    if (!_id || !['approved', 'rejected', 'pending'].includes(status)) {
        return res.status(400).send({ message: 'Invalid request' });
    }
    res.send(await turfs.updateOne({ _id }, { $set: { status } }));
});

app.delete('/admin/turfs/:id', verifyToken, verifyAdmin, async (req, res) => {
    const _id = toObjectId(req.params.id);
    if (!_id) return res.status(400).send({ message: 'Invalid id' });
    res.send(await turfs.deleteOne({ _id }));
});

app.get('/admin/bookings', verifyToken, verifyAdmin, async (req, res) => {
    res.send(await bookings.find().sort({ createdAt: -1 }).toArray());
});

app.get('/admin/payments', verifyToken, verifyAdmin, async (req, res) => {
    res.send(await payments.find().sort({ paidAt: -1 }).toArray());
});

// উপরের কোনো route না মিললে এখানে আসে
app.use((req, res) => {
    res.status(404).send({ message: 'Route not found' });
});

// ৪টা parameter মানে error handler। Express 5-এ async route-এর error নিজে এখানে আসে
app.use((err, req, res, next) => {
    console.error(err);
    res.status(500).send({ message: 'Something went wrong' });
});

app.listen(port, () => {
    console.log(`TurfBook server running on port ${port}`);
});

// Vercel serverless-এ app-টা import করে চালায়
export default app;
