// Admin API। router.use দিয়ে সব route একবারে protected

import { Router } from 'express';
import { users, turfs, bookings, payments, toObjectId } from '../db.js';
import { verifyToken, verifyAdmin } from '../middleware/auth.js';

const router = Router();

// এই router-এর সব route-এ আগে token, তারপর admin যাচাই হবে
router.use(verifyToken, verifyAdmin);

// HELPER: search text-এর regex বিশেষ অক্ষর escape
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Promise.all: ছয়টা query একসাথে।  aggregate $group দিয়ে যোগ ও গণনা
router.get('/stats', async (req, res) => {
    const [totalUsers, totalTurfs, pendingTurfs, totalBookings, revenue, bySport] = await Promise.all([
        users.countDocuments(),
        turfs.countDocuments(),
        turfs.countDocuments({ status: 'pending' }),
        bookings.countDocuments(),
        // aggregate: সব payment-এর amount যোগ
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

router.get('/users', async (req, res) => {
    const query = {};
    if (req.query.search) {
        const regex = { $regex: escapeRegex(String(req.query.search)), $options: 'i' };
        query.$or = [{ name: regex }, { email: regex }];
    }
    if (req.query.role) query.role = String(req.query.role);

    const result = await users.find(query).sort({ createdAt: -1 }).toArray();
    res.send(result);
});

// অনুমোদিত role যাচাই; নিজের role বদলানো নিষেধ
router.patch('/users/:id/role', async (req, res) => {
    const _id = toObjectId(req.params.id);
    const { role } = req.body || {};
    if (!_id || !['player', 'owner', 'admin'].includes(role)) {
        return res.status(400).send({ message: 'Invalid request' });
    }
    // admin নিজের role বদলে নিজেকে lock করতে পারবে না
    if (req.params.id === req.user.id) {
        return res.status(400).send({ message: 'You cannot change your own role' });
    }
    res.send(await users.updateOne({ _id }, { $set: { role } }));
});

router.patch('/users/:id/block', async (req, res) => {
    const _id = toObjectId(req.params.id);
    if (!_id) return res.status(400).send({ message: 'Invalid id' });
    if (req.params.id === req.user.id) {
        return res.status(400).send({ message: 'You cannot block yourself' });
    }
    res.send(await users.updateOne({ _id }, { $set: { isBlocked: Boolean(req.body?.isBlocked) } }));
});

router.get('/turfs', async (req, res) => {
    const query = req.query.status ? { status: String(req.query.status) } : {};
    res.send(await turfs.find(query).sort({ createdAt: -1 }).toArray());
});

router.patch('/turfs/:id/status', async (req, res) => {
    const _id = toObjectId(req.params.id);
    const { status } = req.body || {};
    if (!_id || !['approved', 'rejected', 'pending'].includes(status)) {
        return res.status(400).send({ message: 'Invalid request' });
    }
    res.send(await turfs.updateOne({ _id }, { $set: { status } }));
});

router.delete('/turfs/:id', async (req, res) => {
    const _id = toObjectId(req.params.id);
    if (!_id) return res.status(400).send({ message: 'Invalid id' });
    res.send(await turfs.deleteOne({ _id }));
});

router.get('/bookings', async (req, res) => {
    res.send(await bookings.find().sort({ createdAt: -1 }).toArray());
});

// payment শুধু দেখা যায় — admin হাতে করে 'paid' বানাতে পারবে না
router.get('/payments', async (req, res) => {
    res.send(await payments.find().sort({ paidAt: -1 }).toArray());
});

export default router;
