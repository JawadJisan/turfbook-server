// ==================================================================
// Test user ও sample turf বানানোর আলাদা file।
// main.js (বা index.js) যে .env ও database ব্যবহার করে, এটাও সেটাই করে।
// src/ folder-এর উপর নির্ভর করে না, তাই শুধু main.js থাকলেও চলে।
//
// চালানোর আগে:
//   ১. client (Next.js) চালু থাকতে হবে, কারণ account Better Auth দিয়ে
//      sign up করা হয় (password ঠিকভাবে hash হওয়ার জন্য)
//   ২. server folder-এ .env থাকতে হবে
//
// চালাতে:   npm run seed
// ==================================================================
import 'dotenv/config';
import { MongoClient } from 'mongodb';

const CLIENT_URL = process.env.CLIENT_URL || 'http://localhost:3000';
// live site-এ seed করলে অবশ্যই নিজের SEED_PASSWORD দিন
const PASSWORD = process.env.SEED_PASSWORD || 'Test1234';

// client চালু না থাকলে লম্বা error-এর বদলে পরিষ্কার বার্তা
try {
    await fetch(`${CLIENT_URL}/api/auth/ok`);
} catch {
    console.error(`Client is not running at ${CLIENT_URL}. Start the client first, then run: npm run seed`);
    process.exit(1);
}

const client = new MongoClient(process.env.MONGODB_URI);
const database = client.db(process.env.DB_NAME || 'turfbook');
const users = database.collection('user');
const turfs = database.collection('turfs');

// ---------------- ১. user ----------------
const accounts = [
    { name: 'Admin', email: 'admin@turfbook.test', role: 'admin' },
    { name: 'Rahim Owner', email: 'owner@turfbook.test', role: 'owner' },
    { name: 'Karim Player', email: 'player@turfbook.test', role: 'player' },
];

for (const account of accounts) {
    // আগে থেকে থাকলে বাদ, তাই বারবার চালানো নিরাপদ
    if (await users.findOne({ email: account.email })) {
        console.log('already exists:', account.email);
        continue;
    }

    const res = await fetch(`${CLIENT_URL}/api/auth/sign-up/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: CLIENT_URL },
        // admin হিসেবে sign up করা যায় না, তাই আগে player বানিয়ে পরে database-এ role বদলাই
        body: JSON.stringify({ ...account, role: account.role === 'owner' ? 'owner' : 'player', password: PASSWORD }),
    });
    if (!res.ok) {
        console.error(`Sign up failed for ${account.email}:`, await res.text());
        process.exit(1);
    }

    await users.updateOne({ email: account.email }, { $set: { role: account.role } });
    console.log('created:', account.email, `(${account.role})`);
}

// ---------------- ২. turf ----------------
if ((await turfs.countDocuments()) === 0) {
    const owner = await users.findOne({ email: 'owner@turfbook.test' });
    const image = (id) => `https://images.unsplash.com/${id}?w=900&q=70`;

    // [নাম, sport, এলাকা, দাম, ছবি]
    const samples = [
        ['Kick Off Arena', 'Football', 'Mirpur, Dhaka', 25, 'photo-1529900748604-07564a03e7a6'],
        ['Green Field Turf', 'Football', 'Uttara, Dhaka', 30, 'photo-1575361204480-aadea25e6e68'],
        ['Boundary Box', 'Cricket', 'Dhanmondi, Dhaka', 22, 'photo-1531415074968-036ba1b575da'],
        ['Net Practice Hub', 'Cricket', 'Bashundhara, Dhaka', 18, 'photo-1540747913346-19e32dc3e97e'],
        ['Smash Court', 'Badminton', 'Banani, Dhaka', 12, 'photo-1626224583764-f87db24ac4ea'],
        ['Hoop City', 'Basketball', 'Gulshan, Dhaka', 20, 'photo-1546519638-68e109498ffc'],
    ];

    await turfs.insertMany(
        samples.map(([name, sport, area, pricePerSlot, photo], i) => ({
            name,
            sport,
            area,
            pricePerSlot,
            image: image(photo),
            description: `${name} is a well maintained ${sport.toLowerCase()} ground in ${area} with floodlights, changing room and drinking water.`,
            ownerId: owner._id.toString(),
            ownerName: owner.name,
            ownerEmail: owner.email,
            status: 'approved', // approved, তাই সাথে সাথে public list-এ দেখা যাবে
            isActive: true,
            createdAt: new Date(Date.now() - i * 3600_000), // "newest" sort বোঝা যায়
        })),
    );
    console.log(`created: ${samples.length} turfs`);
} else {
    console.log('turfs already exist, skipped');
}

console.log('Seed complete.');
await client.close();
