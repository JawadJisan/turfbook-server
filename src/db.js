// database-এর সবকিছু এক জায়গায়। অন্য file এখান থেকে collection import করে।

import 'dotenv/config';
import { MongoClient, ObjectId } from 'mongodb';

// প্রথম query-র সময় নিজে connect হয়
// MongoClient প্রথম query-র সময় নিজেই connect হয়ে যায়,
// তাই serverless (Vercel)-এও আলাদা করে connect() ডাকতে হয় না।
export const client = new MongoClient(process.env.MONGODB_URI);
const db = client.db(process.env.DB_NAME || 'turfbook');

// 'user' collection Better Auth নিজে বানায় (নামটা একবচন!)
export const users = db.collection('user');

// আমাদের নিজেদের ৩টা collection
export const turfs = db.collection('turfs');
export const bookings = db.collection('bookings');
export const payments = db.collection('payments');

// unique index: একই মানের দ্বিতীয় document আটকায়।
// partialFilterExpression: শুধু holdsSlot: true booking-এ নিয়ম খাটে
// Unique index = database নিজেই duplicate আটকাবে।
// দুইজন একই সময়ে request পাঠালেও একজনই সফল হবে।
Promise.all([
    // একই turf + date + slot-এ একটাই চালু booking
    bookings.createIndex(
        { turfId: 1, date: 1, slot: 1 },
        { unique: true, partialFilterExpression: { holdsSlot: true } },
    ),
    // একই payment দুইবার save হবে না
    payments.createIndex({ sessionId: 1 }, { unique: true }),
    payments.createIndex({ bookingId: 1 }, { unique: true }),
]).catch((err) => console.error('Index creation failed:', err.message));

// HELPER: regex /^[a-f\d]{24}$/i = শুরু থেকে শেষ পর্যন্ত ঠিক ২৪টা hex অক্ষর।
// ঠিক হলে ObjectId, ভুল হলে null (server crash/500 এড়াতে)
// ভুল id দিলে new ObjectId() error দেয়, তাই আগে যাচাই করি
export const toObjectId = (id) =>
    typeof id === 'string' && /^[a-f\d]{24}$/i.test(id) ? new ObjectId(id) : null;
