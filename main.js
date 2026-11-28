// TurfBook server — সব code এক file-এ (HireLoop module-এর মতো)।
// একই server-এর সাজানো version: index.js + src/ (routes, middleware, db)।
// চালাতে: npm run dev:main
import express from 'express';
import cors from 'cors';
import 'dotenv/config';
import { MongoClient, ObjectId } from 'mongodb';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import Stripe from 'stripe';

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

const app = express();
const port = process.env.PORT || 5000;

// middleware
app.use(cors({ origin: process.env.CLIENT_URL }));
app.use(express.json());

// ================= database =================
const client = new MongoClient(process.env.MONGODB_URI);
const database = client.db(process.env.DB_NAME || 'turfbook');

const users = database.collection('user'); // Better Auth বানায়
const turfs = database.collection('turfs');
const bookings = database.collection('bookings');
const payments = database.collection('payments');

// unique index: database নিজেই duplicate আটকায়
Promise.all([
    bookings.createIndex(
        { turfId: 1, date: 1, slot: 1 },
        { unique: true, partialFilterExpression: { holdsSlot: true } },
    ),
    payments.createIndex({ sessionId: 1 }, { unique: true }),
    payments.createIndex({ bookingId: 1 }, { unique: true }),
]).catch((err) => console.error('Index creation failed:', err.message));

// ================= helpers =================
const toObjectId = (id) =>
    typeof id === 'string' && /^[a-f\d]{24}$/i.test(id) ? new ObjectId(id) : null;

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const SPORTS = ['Football', 'Cricket', 'Badminton', 'Basketball'];
const PUBLIC = { status: 'approved', isActive: true };
const SLOTS = ['06:00 - 07:30', '08:00 - 09:30', '16:00 - 17:30', '18:00 - 19:30', '20:00 - 21:30'];

// owner কোন status থেকে কোন status-এ নিতে পারে
const OWNER_TRANSITIONS = { confirmed: 'pending', rejected: 'pending', completed: 'confirmed' };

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

// ================= JWT & role middleware =================
const CLIENT_URL = process.env.CLIENT_URL;
const JWKS = createRemoteJWKSet(new URL(`${CLIENT_URL}/api/auth/jwks`));

// তুমি কে? না পারলে 401
const verifyToken = async (req, res, next) => {
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) return res.status(401).send({ message: 'Unauthorized' });

    let payload;
    try {
        ({ payload } = await jwtVerify(token, JWKS, { issuer: CLIENT_URL, audience: CLIENT_URL }));
    } catch {
        return res.status(401).send({ message: 'Invalid or expired token' });
    }

    // সর্বশেষ role ও block অবস্থা database থেকে
    const userId = toObjectId(payload.sub);
    const user = userId && (await users.findOne({ _id: userId }));
    if (!user) return res.status(401).send({ message: 'Unauthorized' });
    if (user.isBlocked) return res.status(403).send({ message: 'Your account is blocked' });

    req.user = { id: user._id.toString(), name: user.name, email: user.email, role: user.role };
    next();
};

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

// ================= turfs related apis =================
// search, filter, sort, pagination — সব database-এ
app.get('/turfs', async (req, res) => {
    const { search, sport, sort } = req.query;
    const query = { ...PUBLIC };

    if (search) {
        const regex = { $regex: escapeRegex(String(search)), $options: 'i' };
        query.$or = [{ name: regex }, { area: regex }];
    }
    if (sport) query.sport = String(sport);

    const sortOptions = {
        price_asc: { pricePerSlot: 1 },
        price_desc: { pricePerSlot: -1 },
        newest: { createdAt: -1 },
    };

    const limit = Math.min(Number(req.query.limit) || 9, 50);
    const page = Math.max(Number(req.query.page) || 1, 1);

    const [items, total] = await Promise.all([
        turfs.find(query).sort(sortOptions[sort] || sortOptions.newest).skip((page - 1) * limit).limit(limit).toArray(),
        turfs.countDocuments(query),
    ]);

    res.send({ items, total, page, totalPages: Math.ceil(total / limit) });
});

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

app.get('/turfs/:id', async (req, res) => {
    const _id = toObjectId(req.params.id);
    const turf = _id && (await turfs.findOne({ _id, ...PUBLIC }));
    if (!turf) return res.status(404).send({ message: 'Turf not found' });
    res.send(turf);
});

app.get('/turfs/:id/booked-slots', async (req, res) => {
    const result = await bookings
        .find({ turfId: req.params.id, date: String(req.query.date), holdsSlot: true })
        .project({ slot: 1, _id: 0 })
        .toArray();
    res.send(result.map((b) => b.slot));
});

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

// ================= bookings related apis =================
app.post('/bookings', verifyToken, verifyPlayer, async (req, res) => {
    const { turfId, date, slot, phone, note } = req.body || {};

    const _id = toObjectId(turfId);
    const turf = _id && (await turfs.findOne({ _id, ...PUBLIC }));
    if (!turf) return res.status(404).send({ message: 'Turf not available' });

    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < today) {
        return res.status(400).send({ message: 'Choose today or a future date' });
    }
    if (!SLOTS.includes(slot)) return res.status(400).send({ message: 'Invalid time slot' });
    if (!phone) return res.status(400).send({ message: 'Phone number is required' });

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

app.get('/bookings/my', verifyToken, verifyPlayer, async (req, res) => {
    const result = await bookings.find({ playerId: req.user.id }).sort({ createdAt: -1 }).toArray();
    res.send(result);
});

app.get('/bookings/owner', verifyToken, verifyOwner, async (req, res) => {
    const result = await bookings.find({ ownerId: req.user.id }).sort({ createdAt: -1 }).toArray();
    res.send(result);
});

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
        metadata: { bookingId: booking._id.toString(), playerId: req.user.id },
        success_url: `${process.env.CLIENT_URL}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${process.env.CLIENT_URL}/payment/cancel`,
    });

    res.send({ url: session.url });
});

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

app.use((req, res) => {
    res.status(404).send({ message: 'Route not found' });
});

app.use((err, req, res, next) => {
    console.error(err);
    res.status(500).send({ message: 'Something went wrong' });
});

app.listen(port, () => {
    console.log(`TurfBook server running on port ${port}`);
});

export default app;
