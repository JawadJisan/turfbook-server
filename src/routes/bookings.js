// Booking API: player অনুরোধ ও cancel করে, owner confirm/reject/complete করে

import { Router } from 'express';
import { turfs, bookings, toObjectId } from '../db.js';
import { verifyToken, verifyPlayer, verifyOwner } from '../middleware/auth.js';

const router = Router();

export const SLOTS = ['06:00 - 07:30', '08:00 - 09:30', '16:00 - 17:30', '18:00 - 19:30', '20:00 - 21:30'];

/*
  Booking status pipeline:
    pending   -> confirmed | rejected   (owner)
    pending   -> cancelled              (player)
    confirmed -> completed              (owner, payment হওয়ার পর)
  এর বাইরে কোনো পরিবর্তন server মানবে না।
*/
const OWNER_TRANSITIONS = {
    confirmed: 'pending',
    rejected: 'pending',
    completed: 'confirmed',
};

// turf, তারিখ, slot, phone যাচাই করে insert
router.post('/', verifyToken, verifyPlayer, async (req, res) => {
    const { turfId, date, slot, phone, note } = req.body || {};

    const _id = toObjectId(turfId);
    const turf = _id && (await turfs.findOne({ _id, status: 'approved', isActive: true }));
    if (!turf) return res.status(404).send({ message: 'Turf not available' });

    // en-CA = YYYY-MM-DD আকার, তাই string হিসেবে তুলনা করা যায়
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' }); // YYYY-MM-DD
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < today) {
        return res.status(400).send({ message: 'Choose today or a future date' });
    }
    if (!SLOTS.includes(slot)) return res.status(400).send({ message: 'Invalid time slot' });
    if (!phone) return res.status(400).send({ message: 'Phone number is required' });

    // duplicate slot হলে unique index code 11000 দেয় -> 409
    try {
        const result = await bookings.insertOne({
            turfId,
            // turf পরে edit/delete হলেও booking-এর তথ্য ঠিক থাকবে, তাই copy রাখি
            turfName: turf.name,
            turfImage: turf.image,
            area: turf.area,
            price: turf.pricePerSlot, // ⚠️ দাম সবসময় database থেকে, client থেকে নয়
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
        // 11000 = unique index ভেঙেছে, মানে slot আগেই booked
        if (err.code === 11000) {
            return res.status(409).send({ message: 'This slot is already booked' });
        }
        throw err;
    }
});

// নিজের booking — id URL থেকে না নিয়ে token থেকে নিই,
// তাই অন্যের booking দেখার কোনো উপায় নেই
router.get('/my', verifyToken, verifyPlayer, async (req, res) => {
    const result = await bookings.find({ playerId: req.user.id }).sort({ createdAt: -1 }).toArray();
    res.send(result);
});

router.get('/owner', verifyToken, verifyOwner, async (req, res) => {
    const result = await bookings.find({ ownerId: req.user.id }).sort({ createdAt: -1 }).toArray();
    res.send(result);
});

// filter: আমার + pending
router.patch('/:id/cancel', verifyToken, verifyPlayer, async (req, res) => {
    const _id = toObjectId(req.params.id);
    if (!_id) return res.status(400).send({ message: 'Invalid id' });

    // filter-এই শর্ত: আমার booking + এখনো pending
    const result = await bookings.updateOne(
        { _id, playerId: req.user.id, status: 'pending' },
        { $set: { status: 'cancelled', holdsSlot: false } },
    );
    if (!result.modifiedCount) {
        return res.status(409).send({ message: 'Only your pending booking can be cancelled' });
    }
    res.send(result);
});

router.patch('/:id/status', verifyToken, verifyOwner, async (req, res) => {
    const _id = toObjectId(req.params.id);
    const { status } = req.body || {};
    // Object.hasOwn: অজানা status (যেমন "toString") বাতিল
    const requiredCurrent = Object.hasOwn(OWNER_TRANSITIONS, status) && OWNER_TRANSITIONS[status];
    if (!_id || !requiredCurrent) return res.status(400).send({ message: 'Invalid request' });

    const filter = { _id, ownerId: req.user.id, status: requiredCurrent };
    if (status === 'completed') filter.paymentStatus = 'paid';

    const update = { status };
    if (status === 'rejected') update.holdsSlot = false; // slot আবার খালি

    const result = await bookings.updateOne(filter, { $set: update });
    if (!result.modifiedCount) {
        return res.status(409).send({ message: 'This status change is not allowed' });
    }
    res.send(result);
});

export default router;
