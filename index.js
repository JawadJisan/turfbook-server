import 'dotenv/config';
import express from 'express';
import cors from 'cors';

import turfRoutes from './src/routes/turfs.js';
import bookingRoutes from './src/routes/bookings.js';
import paymentRoutes from './src/routes/payments.js';
import adminRoutes from './src/routes/admin.js';

const app = express();
const port = process.env.PORT || 5000;

// শুধু আমাদের client থেকে browser request আসতে পারবে
app.use(cors({ origin: process.env.CLIENT_URL }));

app.use(express.json());

app.get('/', (req, res) => {
    res.send('TurfBook server is running');
});

// প্রতিটা feature-এর route আলাদা ফাইলে
app.use('/turfs', turfRoutes);
app.use('/bookings', bookingRoutes);
app.use('/payments', paymentRoutes);
app.use('/admin', adminRoutes);

app.use((req, res) => {
    res.status(404).send({ message: 'Route not found' });
});

// Express 5-এ async function-এর error নিজে থেকেই এখানে চলে আসে, try/catch লাগে না
app.use((err, req, res, next) => {
    console.error(err);
    res.status(500).send({ message: 'Something went wrong' });
});

app.listen(port, () => {
    console.log(`TurfBook server running on port ${port}`);
});

// Vercel-এ deploy করার জন্য export দরকার
export default app;
