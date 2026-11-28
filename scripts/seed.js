// Test data বানানোর script (server চলার অংশ নয়)

/*
  Test account ও sample data বানায়। আগে client (Next.js) চালু রাখতে হবে,
  কারণ account Better Auth দিয়ে sign up করা হয় (password ঠিকভাবে hash হওয়ার জন্য)।

  চালাতে:  npm run seed
*/
import 'dotenv/config';
import { client, users, turfs } from '../src/db.js';

const CLIENT_URL = process.env.CLIENT_URL;
const PASSWORD = process.env.SEED_PASSWORD || 'Test1234';

const accounts = [
    { name: 'Admin', email: 'admin@turfbook.test', role: 'admin' },
    { name: 'Rahim Owner', email: 'owner@turfbook.test', role: 'owner' },
    { name: 'Karim Player', email: 'player@turfbook.test', role: 'player' },
];

// আগে থেকে থাকলে বাদ (continue), তাই বারবার চালানো নিরাপদ
for (const account of accounts) {
    if (await users.findOne({ email: account.email })) continue;

    const res = await fetch(`${CLIENT_URL}/api/auth/sign-up/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: CLIENT_URL },
        // admin হিসেবে sign up করা যায় না, তাই আগে player তারপর DB-তে বদলাই
        body: JSON.stringify({ ...account, role: account.role === 'owner' ? 'owner' : 'player', password: PASSWORD }),
    });
    if (!res.ok) throw new Error(`Sign up failed for ${account.email}: ${await res.text()}`);
    await users.updateOne({ email: account.email }, { $set: { role: account.role } });
}

// turf না থাকলে তবেই sample ঢোকাই
if ((await turfs.countDocuments()) === 0) {
    const owner = await users.findOne({ email: 'owner@turfbook.test' });
    const image = (id) => `https://images.unsplash.com/${id}?w=900&q=70`;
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
            status: 'approved',
            isActive: true,
            createdAt: new Date(Date.now() - i * 3600_000),
        })),
    );
}

console.log('Seed complete. Accounts:', accounts.map((a) => a.email).join(', '));
// connection বন্ধ না করলে script শেষ হতো না
await client.close();
