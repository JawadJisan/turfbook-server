// Middleware = request আর route-এর মাঝের দারোয়ান।
// next() = ভেতরে যাও;  res.send() = এখান থেকেই ফেরত

import 'dotenv/config';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { users, toObjectId } from '../db.js';

/*
  JWT কীভাবে কাজ করে:
  1. Login-এর পর Better Auth (Next.js) একটা JWT বানায় এবং তার PRIVATE key দিয়ে sign করে।
  2. Client সেই token header-এ পাঠায়:  Authorization: Bearer <token>
  3. Express server Next.js থেকে PUBLIC key (JWKS) এনে signature যাচাই করে।
     token কেউ বদলালে বা মেয়াদ শেষ হলে যাচাই fail করবে।
*/
const CLIENT_URL = process.env.CLIENT_URL;
const JWKS = createRemoteJWKSet(new URL(`${CLIENT_URL}/api/auth/jwks`));

// ধাপ ১: তুমি কে? (Authentication) — না পারলে 401
export const verifyToken = async (req, res, next) => {
    // "Bearer <token>" থেকে token আলাদা করি। ?. header না থাকলে error আটকায়
    const token = req.headers.authorization?.split(' ')[1];
    if (!token) {
        return res.status(401).send({ message: 'Unauthorized' });
    }

    // signature, issuer, audience, মেয়াদ যাচাই। ভুল হলে catch -> 401
    let payload;
    try {
        ({ payload } = await jwtVerify(token, JWKS, {
            issuer: CLIENT_URL,
            audience: CLIENT_URL,
        }));
    } catch {
        return res.status(401).send({ message: 'Invalid or expired token' });
    }

    // token-এর ভেতরের role পুরোনো হতে পারে (admin হয়তো একটু আগে বদলেছে/block করেছে),
    // তাই সর্বশেষ তথ্য database থেকে নিই।
    const userId = toObjectId(payload.sub);
    const user = userId && (await users.findOne({ _id: userId }));
    if (!user) {
        return res.status(401).send({ message: 'Unauthorized' });
    }
    if (user.isBlocked) {
        return res.status(403).send({ message: 'Your account is blocked' });
    }

    // পরের ধাপগুলো এখান থেকে user পায়
    req.user = {
        id: user._id.toString(),
        name: user.name,
        email: user.email,
        role: user.role,
    };
    next();
};

// role দিলে middleware বানিয়ে দেয় (function returning function)
// ধাপ ২: তোমার কি অনুমতি আছে? (Authorization) — না থাকলে 403
// verifyToken-এর পরে ব্যবহার করতে হবে, কারণ req.user ওখানেই বসে।
const verifyRole = (role) => (req, res, next) => {
    if (req.user.role !== role) {
        return res.status(403).send({ message: 'Forbidden' });
    }
    next();
};

export const verifyPlayer = verifyRole('player');
export const verifyOwner = verifyRole('owner');
export const verifyAdmin = verifyRole('admin');
