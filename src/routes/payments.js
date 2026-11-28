// Stripe: ১) checkout session বানানো  ২) ফিরে এলে যাচাই করে save  ৩) history

import { Router } from 'express';
import Stripe from 'stripe';
import { bookings, payments, toObjectId } from '../db.js';
import { verifyToken, verifyPlayer } from '../middleware/auth.js';

// secret key শুধু server-এ
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
const router = Router();

// ধাপ ১: Checkout Session বানানো
router.post('/checkout', verifyToken, verifyPlayer, async (req, res) => {
    const _id = toObjectId(req.body?.bookingId);
    // শর্ত: আমার booking + owner confirm করেছে + এখনো unpaid
    const booking =
        _id &&
        (await bookings.findOne({ _id, playerId: req.user.id, status: 'confirmed', paymentStatus: 'unpaid' }));
    if (!booking) return res.status(409).send({ message: 'This booking cannot be paid' });

    const session = await stripe.checkout.sessions.create({
        mode: 'payment', // subscription হলে 'subscription'
        customer_email: req.user.email,
        line_items: [
            {
                quantity: 1,
                // price_data: Dashboard-এ আগে product না বানিয়ে dynamic দাম
                price_data: {
                    currency: 'usd',
                    unit_amount: Math.round(booking.price * 100), // cent-এ
                    product_data: { name: `${booking.turfName} (${booking.date}, ${booking.slot})` },
                },
            },
        ],
        // {CHECKOUT_SESSION_ID} Stripe নিজে বসায়
        // metadata পরে ফেরত আসে — কোন booking-এর টাকা তা এখান থেকে জানি
        metadata: { bookingId: booking._id.toString(), playerId: req.user.id },
        success_url: `${process.env.CLIENT_URL}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${process.env.CLIENT_URL}/payment/cancel`,
    });

    res.send({ url: session.url });
});

// ধাপ ২: Success page থেকে যাচাই। Browser-এর কথা বিশ্বাস করি না,
// Stripe-কে জিজ্ঞেস করি payment আসলেই হয়েছে কিনা।
router.post('/checkout-verify', verifyToken, verifyPlayer, async (req, res) => {
    const { sessionId } = req.body || {};
    if (!sessionId) return res.status(400).send({ message: 'Session ID is required' });

    const session = await stripe.checkout.sessions.retrieve(sessionId);
    if (session.metadata.playerId !== req.user.id) {
        return res.status(403).send({ message: 'Forbidden' });
    }
    if (session.payment_status !== 'paid') {
        return res.status(402).send({ message: 'Payment not completed' });
    }

    // session বানানোর সময় যা রেখেছিলাম তা ফেরত পাই
    const { bookingId } = session.metadata;
    const booking = await bookings.findOne({ _id: toObjectId(bookingId) });
    if (!booking) return res.status(404).send({ message: 'Booking not found' });

    // page reload করলে payment যেন দুইবার save না হয়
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
            if (err.code !== 11000) throw err; // একই সাথে দুটো request (unique index আটকায়)
        }
    }

    await bookings.updateOne({ _id: booking._id }, { $set: { paymentStatus: 'paid' } });
    res.send(await payments.findOne({ bookingId }));
});

// শুধু নিজের payment
router.get('/my', verifyToken, verifyPlayer, async (req, res) => {
    const result = await payments.find({ playerId: req.user.id }).sort({ paidAt: -1 }).toArray();
    res.send(result);
});

export default router;
