// Turf API: public (list, details) এবং owner (নিজের turf CRUD)

import { Router } from 'express';
import { turfs, bookings, toObjectId } from '../db.js';
import { verifyToken, verifyOwner } from '../middleware/auth.js';

// Router = ছোট app; index.js এটাকে '/turfs' prefix-এ বসায়
const router = Router();

const SPORTS = ['Football', 'Cricket', 'Badminton', 'Basketball'];
// public page-এ শুধু approved + active turf দেখাবে
const PUBLIC = { status: 'approved', isActive: true };

// HELPER: regex-এর বিশেষ অক্ষরের আগে \ বসায়।  g = সবগুলো, $& = মিলে যাওয়া অক্ষর
// user-এর লেখা search text regex-এ দেওয়ার আগে special character escape করি
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// HELPER: body থেকে শুধু অনুমোদিত field নিয়ে যাচাই; বাতিল হলে null
// client যা পাঠায় সব নিই না — শুধু অনুমোদিত field নিয়ে যাচাই করি।
// নাহলে কেউ body-তে status: 'approved' পাঠিয়ে নিজেই approve করে নিত।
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

// search + filter + sort + pagination, সবই database query-তে
// GET /turfs?search=&sport=&sort=price_asc|price_desc|newest&page=1&limit=9
// Search, filter, sort, pagination — সবই database-এ হয় (Challenge requirement)
router.get('/', async (req, res) => {
    const { search, sport, sort } = req.query;
    const query = { ...PUBLIC };

    // $or: নাম অথবা এলাকায় আংশিক মিল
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

    // limit সর্বোচ্চ ৫০; skip দিয়ে আগের page বাদ
    const limit = Math.min(Number(req.query.limit) || 9, 50);
    const page = Math.max(Number(req.query.page) || 1, 1);

    const [items, total] = await Promise.all([
        turfs
            .find(query)
            .sort(sortOptions[sort] || sortOptions.newest)
            .skip((page - 1) * limit)
            .limit(limit)
            .toArray(),
        turfs.countDocuments(query),
    ]);

    res.send({ items, total, page, totalPages: Math.ceil(total / limit) });
});

// Owner-এর নিজের turf — '/:id'-এর আগে লিখতে হবে, নাহলে 'mine'-কে id ভাববে
router.get('/mine', verifyToken, verifyOwner, async (req, res) => {
    const result = await turfs.find({ ownerId: req.user.id }).sort({ createdAt: -1 }).toArray();
    res.send(result);
});

router.get('/mine/:id', verifyToken, verifyOwner, async (req, res) => {
    const _id = toObjectId(req.params.id);
    const turf = _id && (await turfs.findOne({ _id, ownerId: req.user.id }));
    if (!turf) return res.status(404).send({ message: 'Turf not found' });
    res.send(turf);
});

router.get('/:id', async (req, res) => {
    const _id = toObjectId(req.params.id);
    const turf = _id && (await turfs.findOne({ _id, ...PUBLIC }));
    if (!turf) return res.status(404).send({ message: 'Turf not found' });
    res.send(turf);
});

// কোনো দিনে কোন slot গুলো আগেই booked
router.get('/:id/booked-slots', async (req, res) => {
    const result = await bookings
        .find({ turfId: req.params.id, date: String(req.query.date), holdsSlot: true })
        .project({ slot: 1, _id: 0 })
        .toArray();
    res.send(result.map((b) => b.slot));
});

// নতুন turf সবসময় pending; owner-এর তথ্য token থেকে
router.post('/', verifyToken, verifyOwner, async (req, res) => {
    const data = readTurfBody(req.body);
    if (!data) return res.status(400).send({ message: 'All fields are required' });

    const result = await turfs.insertOne({
        ...data,
        // owner-এর তথ্য token থেকে আসে, client থেকে নয়
        ownerId: req.user.id,
        ownerName: req.user.name,
        ownerEmail: req.user.email,
        status: 'pending',
        isActive: true,
        createdAt: new Date(),
    });
    res.status(201).send(result);
});

// filter-এ ownerId = ownership check
router.patch('/:id', verifyToken, verifyOwner, async (req, res) => {
    const _id = toObjectId(req.params.id);
    const data = readTurfBody(req.body);
    if (!_id || !data) return res.status(400).send({ message: 'Invalid data' });

    // Ownership check: filter-এ ownerId থাকায় অন্যের turf update হবে না
    const result = await turfs.updateOne(
        { _id, ownerId: req.user.id },
        { $set: { ...data, status: 'pending' } }, // edit করলে আবার approval লাগবে
    );
    if (!result.matchedCount) return res.status(404).send({ message: 'Turf not found' });
    res.send(result);
});

router.patch('/:id/active', verifyToken, verifyOwner, async (req, res) => {
    const _id = toObjectId(req.params.id);
    if (!_id) return res.status(400).send({ message: 'Invalid id' });
    const result = await turfs.updateOne(
        { _id, ownerId: req.user.id },
        { $set: { isActive: Boolean(req.body.isActive) } },
    );
    if (!result.matchedCount) return res.status(404).send({ message: 'Turf not found' });
    res.send(result);
});

router.delete('/:id', verifyToken, verifyOwner, async (req, res) => {
    const _id = toObjectId(req.params.id);
    if (!_id) return res.status(400).send({ message: 'Invalid id' });
    const result = await turfs.deleteOne({ _id, ownerId: req.user.id });
    if (!result.deletedCount) return res.status(404).send({ message: 'Turf not found' });
    res.send(result);
});

export default router;
