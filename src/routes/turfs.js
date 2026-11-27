import { Router } from 'express';
import { turfs, bookings, toObjectId } from '../db.js';

const router = Router();

const SPORTS = ['Football', 'Cricket', 'Badminton', 'Basketball'];
// public page-এ শুধু approved + active turf দেখাবে
const PUBLIC = { status: 'approved', isActive: true };

// user-এর লেখা search text regex-এ দেওয়ার আগে special character escape করি
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// GET /turfs?search=&sport=&sort=price_asc|price_desc|newest&page=1&limit=9
// Search, filter, sort, pagination — সবই database-এ হয় (Challenge requirement)
router.get('/', async (req, res) => {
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

export default router;
